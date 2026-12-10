/**
 * T3: 업체 도메인 이전 — Webhook 대기 건 이관 · 백필 범위 (실 Postgres)
 *
 * - Webhook URL 변경 시 PENDING·CLAIMED Delivery만 새 URL로 옮기고 FAILED·DELIVERED 기록은 그대로 둔다.
 * - URL을 지우면 대기 건은 SKIPPED로 멈춘다.
 * - Event Scanner 백필은 webhook_enabled_at 이후 이벤트만 채운다.
 */
import type { ConfigService } from '@nestjs/config';
import type { DataSource } from 'typeorm';

import type { AuditLogService } from '../../../src/modules/admins/audit-log.service';
import { PartnerExchangeEventType } from '../../../src/modules/partners/domain/enums/partner-exchange-event-type.enum';
import { PartnerWebhookDeliveryStatus } from '../../../src/modules/partners/domain/enums/partner-webhook-delivery-status.enum';
import { PartnerClientSecretEntity } from '../../../src/modules/partners/infrastructure/entities/partner-client-secret.entity';
import { PartnerClientEntity } from '../../../src/modules/partners/infrastructure/entities/partner-client.entity';
import { PartnerEntity } from '../../../src/modules/partners/infrastructure/entities/partner.entity';
import { PartnerWebhookDeliveryEntity } from '../../../src/modules/partners/infrastructure/entities/partner-webhook-delivery.entity';
import { PartnerClientsService } from '../../../src/modules/partners/partner-clients.service';
import { PartnerWebhookDeliveriesService } from '../../../src/modules/partners/partner-webhook-deliveries.service';
import { PartnerWebhookDeliveryWorker } from '../../../src/modules/partners/partner-webhook-delivery.worker';
import { seedReadyChargeForSettle } from '../setup/fixtures';
import {
  destroySharedIntegrationDataSource,
  resetIntegrationDb,
} from '../setup/harness';

const OLD_URL = 'https://old-shop.example/hooks';
const NEW_URL = 'https://new-shop.example/hooks';

/** partner_exchange_events는 (거래, 이벤트 종류)가 유일하다. 같은 거래에 두 건이면 종류를 달리 준다. */
async function insertEvent(
  ds: DataSource,
  exchangeId: string,
  createdAt: Date,
  eventType: PartnerExchangeEventType = PartnerExchangeEventType.MERCHANT_PAYMENT_COMPLETED,
): Promise<string> {
  const rows: Array<{ id: string }> = await ds.query(
    `INSERT INTO partner_exchange_events (partner_exchange_id, event_type, payload, created_at)
     VALUES ($1, $2, NULL, $3) RETURNING id`,
    [exchangeId, eventType, createdAt],
  );
  return rows[0].id;
}

function clientsService(ds: DataSource): PartnerClientsService {
  return new PartnerClientsService(
    ds.getRepository(PartnerEntity),
    ds.getRepository(PartnerClientEntity),
    ds.getRepository(PartnerClientSecretEntity),
    {
      writeInTransaction: jest.fn().mockResolvedValue(undefined),
    } as unknown as AuditLogService,
    ds,
    { getOrThrow: jest.fn() } as unknown as ConfigService,
  );
}

describe('T3 Webhook 도메인 이전 (Delivery 이관 · 백필 범위)', () => {
  afterAll(async () => {
    await destroySharedIntegrationDataSource();
  });

  it('URL 변경: 대기 건만 새 URL로 옮기고, URL 삭제: 대기 건을 SKIPPED로 멈춘다', async () => {
    const ds = await resetIntegrationDb();
    const ready = await seedReadyChargeForSettle(ds);
    const client = ready.fixture.client;
    const enabledAt = new Date('2026-12-01T00:00:00.000Z');
    await ds
      .getRepository(PartnerClientEntity)
      .update(client.id, { webhookUrl: OLD_URL, webhookEnabledAt: enabledAt });

    const deliveryRepo = ds.getRepository(PartnerWebhookDeliveryEntity);
    const makeDelivery = async (
      status: PartnerWebhookDeliveryStatus,
      eventType: PartnerExchangeEventType,
    ) => {
      const eventId = await insertEvent(
        ds,
        ready.exchange.id,
        new Date(),
        eventType,
      );
      return deliveryRepo.save(
        deliveryRepo.create({
          partnerExchangeEventId: eventId,
          partnerClientId: client.id,
          destinationUrl: OLD_URL,
          status,
          attemptCount: 1,
          nextAttemptAt: new Date(),
          lockedBy: null,
          leaseExpiresAt: null,
          fenceToken: '0',
          httpStatus: null,
          lastError: null,
          deliveredAt: null,
        }),
      );
    };
    const pending = await makeDelivery(
      PartnerWebhookDeliveryStatus.PENDING,
      PartnerExchangeEventType.MERCHANT_PAYMENT_COMPLETED,
    );
    const failed = await makeDelivery(
      PartnerWebhookDeliveryStatus.FAILED,
      PartnerExchangeEventType.MERCHANT_PAYMENT_FAILED,
    );

    const service = clientsService(ds);
    const moved = await service.updateClient(
      'admin-1',
      ready.fixture.partner.id,
      client.id,
      { webhookUrl: NEW_URL, reason: '도메인 이전' },
      null,
    );

    expect(moved.changeSummary).toMatchObject({
      changedFields: ['webhookUrl'],
      webhookDeliveriesRedirected: 1,
      webhookDeliveriesSkipped: 0,
    });
    expect(
      (await deliveryRepo.findOneByOrFail({ id: pending.id })).destinationUrl,
    ).toBe(NEW_URL);
    expect(
      (await deliveryRepo.findOneByOrFail({ id: failed.id })).destinationUrl,
    ).toBe(OLD_URL);
    // URL → URL 변경은 계속 켜진 상태라 켠 시각을 유지한다
    expect(
      (
        await ds
          .getRepository(PartnerClientEntity)
          .findOneByOrFail({ id: client.id })
      ).webhookEnabledAt,
    ).toEqual(enabledAt);

    const removed = await service.updateClient(
      'admin-1',
      ready.fixture.partner.id,
      client.id,
      { webhookUrl: null, reason: 'Webhook 중단' },
      null,
    );

    expect(removed.changeSummary.webhookDeliveriesSkipped).toBe(1);
    const skipped = await deliveryRepo.findOneByOrFail({ id: pending.id });
    expect(skipped.status).toBe(PartnerWebhookDeliveryStatus.SKIPPED);
    expect(skipped.lastError).toBe('WEBHOOK_URL_REMOVED');
    expect((await deliveryRepo.findOneByOrFail({ id: failed.id })).status).toBe(
      PartnerWebhookDeliveryStatus.FAILED,
    );
    expect(
      (
        await ds
          .getRepository(PartnerClientEntity)
          .findOneByOrFail({ id: client.id })
      ).webhookEnabledAt,
    ).toBeNull();
  });

  it('백필: Webhook URL을 켜기 전 이벤트는 채우지 않고, 켠 뒤 누락된 이벤트만 채운다', async () => {
    const ds = await resetIntegrationDb();
    const ready = await seedReadyChargeForSettle(ds);
    const client = ready.fixture.client;
    const enabledAt = new Date(Date.now() - 60 * 60 * 1000);
    await ds
      .getRepository(PartnerClientEntity)
      .update(client.id, { webhookUrl: NEW_URL, webhookEnabledAt: enabledAt });

    const beforeEnable = await insertEvent(
      ds,
      ready.exchange.id,
      new Date(enabledAt.getTime() - 24 * 60 * 60 * 1000),
    );
    const afterEnable = await insertEvent(
      ds,
      ready.exchange.id,
      new Date(enabledAt.getTime() + 60 * 1000),
      PartnerExchangeEventType.MERCHANT_PAYMENT_FAILED,
    );

    const worker = new PartnerWebhookDeliveryWorker(
      ds,
      new PartnerWebhookDeliveriesService(
        ds.getRepository(PartnerWebhookDeliveryEntity),
      ),
      { getOrThrow: jest.fn() } as unknown as ConfigService,
    );
    await (
      worker as unknown as { backfillMissingDeliveries: () => Promise<void> }
    ).backfillMissingDeliveries();

    const deliveries = await ds
      .getRepository(PartnerWebhookDeliveryEntity)
      .find({ where: { partnerClientId: client.id } });
    expect(deliveries.map((d) => d.partnerExchangeEventId)).toEqual([
      afterEnable,
    ]);
    expect(deliveries[0].destinationUrl).toBe(NEW_URL);
    expect(beforeEnable).not.toBe(afterEnable);
  });
});
