import { EntityManager, QueryFailedError, Repository } from 'typeorm';

import { NotificationEventType } from './domain/enums/notification-event-type.enum';
import { NotificationOutboxStatus } from './domain/enums/notification-outbox-status.enum';
import { NotificationReferenceType } from './domain/enums/notification-reference-type.enum';
import { NotificationEventEntity } from './infrastructure/entities/notification-event.entity';
import { NotificationOutboxEntity } from './infrastructure/entities/notification-outbox.entity';
import { NotificationRecipientEntity } from './infrastructure/entities/notification-recipient.entity';
import { UserNotificationPreferencesEntity } from './infrastructure/entities/user-notification-preferences.entity';
import { NotificationStreamService } from './notification-stream.service';
import { NotificationService } from './notification.service';

type Row = Record<string, unknown>;

/** event / recipient / outbox / preferences 저장소를 메모리 배열로 흉내 낸다 */
function createInMemoryManager(
  preferenceRows: Row[] = [],
) {
  const events: Row[] = [];
  const recipients: Row[] = [];
  const outbox: Row[] = [];
  let seq = 0;

  const repoFor = (rows: Row[]) => ({
    create: (data: Row) => ({ ...data }),
    findOne: ({ where }: { where: Row }) =>
      Promise.resolve(
        rows.find((row) =>
          Object.entries(where).every(([key, value]) => row[key] === value),
        ) ?? null,
      ),
    save: (data: Row) => {
      if (
        rows === recipients &&
        rows.some(
          (row) =>
            row.notificationEventId === data.notificationEventId &&
            row.recipientUserId === data.recipientUserId,
        )
      ) {
        return Promise.reject(
          new QueryFailedError('INSERT', [], {
            code: '23505',
          } as unknown as Error),
        );
      }
      const saved = { id: `id-${++seq}`, createdAt: new Date(), ...data };
      rows.push(saved);
      return Promise.resolve(saved);
    },
  });

  const repos = new Map<unknown, ReturnType<typeof repoFor>>([
    [NotificationEventEntity, repoFor(events)],
    [NotificationRecipientEntity, repoFor(recipients)],
    [NotificationOutboxEntity, repoFor(outbox)],
    [UserNotificationPreferencesEntity, repoFor(preferenceRows)],
  ]);

  const manager = {
    getRepository: (entity: unknown) => repos.get(entity),
    transaction: <T>(work: (inner: EntityManager) => Promise<T>) =>
      work(manager as unknown as EntityManager),
  };

  return {
    manager: manager as unknown as EntityManager,
    events,
    recipients,
    outbox,
    preferences: preferenceRows,
  };
}

function createService(
  preferencesRepo?: Repository<UserNotificationPreferencesEntity>,
) {
  const publishToUser = jest.fn();
  const prefsStore: Row[] = [];
  const defaultPrefsRepo = {
    findOne: ({ where }: { where: { userId: string } }) =>
      Promise.resolve(
        prefsStore.find((row) => row.userId === where.userId) ?? null,
      ),
    create: (data: Row) => ({ ...data }),
    save: (data: Row) => {
      const idx = prefsStore.findIndex((row) => row.userId === data.userId);
      if (idx >= 0) {
        prefsStore[idx] = { ...prefsStore[idx], ...data };
        return Promise.resolve(prefsStore[idx]);
      }
      prefsStore.push(data);
      return Promise.resolve(data);
    },
  } as unknown as Repository<UserNotificationPreferencesEntity>;

  const service = new NotificationService(
    {} as Repository<NotificationEventEntity>,
    {} as Repository<NotificationRecipientEntity>,
    {} as Repository<NotificationOutboxEntity>,
    preferencesRepo ?? defaultPrefsRepo,
    { publishToUser } as unknown as NotificationStreamService,
  );

  return { service, publishToUser, prefsStore };
}

describe('NotificationService.enqueueTradePushInTransaction', () => {
  const { service, publishToUser } = createService();

  const base = {
    eventType: NotificationEventType.TRADE_COMPLETED,
    actorUserId: null,
    referenceType: NotificationReferenceType.TRADE,
    referenceId: 'trade-1',
    deepLink: '/trade?tradeId=trade-1',
    tradeId: 'trade-1',
  };

  beforeEach(() => publishToUser.mockClear());

  it('양쪽 알림은 사건 1건 + 역할별 수신자 2건으로 저장된다', async () => {
    const db = createInMemoryManager();

    await service.enqueueTradePushInTransaction(db.manager, {
      ...base,
      recipientUserId: 'buyer-1',
      recipientRole: 'BUYER',
      snapshot: { coinAmount: '300000', counterpartyNicknameMasked: '판**' },
    });
    await service.enqueueTradePushInTransaction(db.manager, {
      ...base,
      recipientUserId: 'seller-1',
      recipientRole: 'SELLER',
      snapshot: { coinAmount: '300000', counterpartyNicknameMasked: '구**' },
    });

    expect(db.events).toHaveLength(1);
    expect(db.recipients).toHaveLength(2);
    expect(db.outbox).toHaveLength(2);
    expect(new Set(db.outbox.map((row) => row.notificationEventId))).toEqual(
      new Set([db.events[0].id]),
    );

    const [buyer, seller] = db.recipients;
    expect(buyer).toMatchObject({
      recipientUserId: 'buyer-1',
      recipientRole: 'BUYER',
      payload: { coinAmount: '300000', counterpartyNicknameMasked: '판**' },
    });
    expect(seller).toMatchObject({
      recipientUserId: 'seller-1',
      recipientRole: 'SELLER',
      payload: { coinAmount: '300000', counterpartyNicknameMasked: '구**' },
    });
    expect(buyer.message).not.toEqual(seller.message);
    expect(publishToUser).toHaveBeenCalledTimes(2);
  });

  it('같은 수신자 재발송은 무시된다', async () => {
    const db = createInMemoryManager();
    const input = {
      ...base,
      recipientUserId: 'buyer-1',
      recipientRole: 'BUYER' as const,
    };

    await service.enqueueTradePushInTransaction(db.manager, input);
    await service.enqueueTradePushInTransaction(db.manager, input);

    expect(db.events).toHaveLength(1);
    expect(db.recipients).toHaveLength(1);
    expect(db.outbox).toHaveLength(1);
  });

  it('tradePush off이면 outbox는 SKIPPED + PREFERENCE_DISABLED, recipient는 유지', async () => {
    const db = createInMemoryManager([
      {
        userId: 'buyer-1',
        tradePush: false,
        disputePush: true,
        registrationPush: true,
      },
    ]);

    await service.enqueueTradePushInTransaction(db.manager, {
      ...base,
      recipientUserId: 'buyer-1',
      recipientRole: 'BUYER',
    });

    expect(db.recipients).toHaveLength(1);
    expect(db.outbox).toHaveLength(1);
    expect(db.outbox[0]).toMatchObject({
      status: NotificationOutboxStatus.SKIPPED,
      lastError: 'PREFERENCE_DISABLED',
      recipientUserId: 'buyer-1',
    });
    expect(publishToUser).toHaveBeenCalledTimes(1);
  });
});

describe('NotificationService preferences', () => {
  it('GET은 행이 없으면 기본값 true를 반환한다', async () => {
    const { service } = createService();
    await expect(service.getPreferences('user-1')).resolves.toEqual({
      tradePush: true,
      disputePush: true,
      registrationPush: true,
    });
  });

  it('PATCH는 upsert 후 전체 preference를 반환한다', async () => {
    const { service, prefsStore } = createService();

    const first = await service.updatePreferences('user-1', {
      tradePush: false,
    });
    expect(first).toEqual({
      tradePush: false,
      disputePush: true,
      registrationPush: true,
    });
    expect(prefsStore).toHaveLength(1);

    const second = await service.updatePreferences('user-1', {
      disputePush: false,
    });
    expect(second).toEqual({
      tradePush: false,
      disputePush: false,
      registrationPush: true,
    });
    expect(prefsStore).toHaveLength(1);
  });
});
