import { ConflictException, ForbiddenException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

import { UserService } from '../users/user.service';
import { SupportConversationStatus } from './domain/enums/support-conversation-status.enum';
import { SupportEscalatedTo } from './domain/enums/support-escalated-to.enum';
import { SupportMessageAuthorType } from './domain/enums/support-message-author-type.enum';
import { SupportOpsStatus } from './domain/enums/support-ops-status.enum';
import { SupportConversationEntity } from './infrastructure/entities/support-conversation.entity';
import { SupportMessageEntity } from './infrastructure/entities/support-message.entity';
import { SupportService } from './support.service';

const USER_ID = 'user-1';
const ADMIN_ID = 'admin-1';
const CONV_ID = 'conv-1';

type Store = {
  conversations: Map<string, SupportConversationEntity>;
  messages: SupportMessageEntity[];
};

function createStore(): Store {
  return {
    conversations: new Map(),
    messages: [],
  };
}

function seedOpenConversation(store: Store): SupportConversationEntity {
  const now = new Date();
  const row = {
    id: CONV_ID,
    userId: USER_ID,
    status: SupportConversationStatus.OPEN,
    opsStatus: SupportOpsStatus.QUEUED,
    topic: 'account.pin',
    leafId: 'leaf-1',
    tradeId: null,
    source: 'guide-chat',
    assigneeAdminId: null,
    escalatedDisputeId: null,
    escalatedTo: null,
    lastMessageAt: now,
    assignedAt: null,
    closedAt: null,
    createdAt: now,
    updatedAt: now,
  } as SupportConversationEntity;
  store.conversations.set(CONV_ID, row);
  return row;
}

describe('SupportService', () => {
  let service: SupportService;
  let store: Store;

  beforeEach(async () => {
    store = createStore();

    const conversationRepo = {
      findOne: jest.fn(async ({ where }: { where: Record<string, unknown> }) => {
        if (where.id) {
          return store.conversations.get(String(where.id)) ?? null;
        }
        if (where.userId) {
          for (const row of store.conversations.values()) {
            if (
              row.userId === where.userId &&
              row.status !== SupportConversationStatus.CLOSED
            ) {
              return row;
            }
          }
          return null;
        }
        return null;
      }),
      findAndCount: jest.fn(async ({ where }: { where: Record<string, unknown> }) => {
        const rows = [...store.conversations.values()].filter((row) => {
          if (where.userId && row.userId !== where.userId) return false;
          return true;
        });
        return [rows, rows.length];
      }),
      create: jest.fn((data: Partial<SupportConversationEntity>) => {
        const now = new Date();
        return {
          id: `conv-${store.conversations.size + 1}`,
          assignedAt: null,
          closedAt: null,
          createdAt: now,
          updatedAt: now,
          ...data,
        } as SupportConversationEntity;
      }),
      save: jest.fn(async (row: SupportConversationEntity) => {
        store.conversations.set(row.id, row);
        return row;
      }),
      createQueryBuilder: jest.fn(() => {
        const state: { skip?: number; take?: number } = {};
        const qb = {
          orderBy: () => qb,
          skip: (n: number) => {
            state.skip = n;
            return qb;
          },
          take: (n: number) => {
            state.take = n;
            return qb;
          },
          andWhere: () => qb,
          getManyAndCount: async () => {
            const rows = [...store.conversations.values()].filter(
              (r) => r.status !== SupportConversationStatus.CLOSED,
            );
            return [rows, rows.length];
          },
        };
        return qb;
      }),
    };

    const messageRepo = {
      findAndCount: jest.fn(
        async ({
          where,
        }: {
          where: { conversationId: string; isInternal?: boolean };
        }) => {
          const rows = store.messages.filter((m) => {
            if (m.conversationId !== where.conversationId) return false;
            if (where.isInternal === false && m.isInternal) return false;
            return true;
          });
          return [rows, rows.length];
        },
      ),
      create: jest.fn((data: Partial<SupportMessageEntity>) => {
        return {
          id: `msg-${store.messages.length + 1}`,
          createdAt: new Date(),
          ...data,
        } as SupportMessageEntity;
      }),
      save: jest.fn(async (row: SupportMessageEntity) => {
        store.messages.push(row);
        return row;
      }),
    };

    const manager = {
      getRepository: (entity: unknown) => {
        if (entity === SupportConversationEntity) {
          return {
            save: conversationRepo.save,
            createQueryBuilder: () => ({
              setLock: () => ({
                where: () => ({
                  getOne: async () =>
                    store.conversations.get(CONV_ID) ??
                    [...store.conversations.values()][0] ??
                    null,
                }),
              }),
            }),
          };
        }
        if (entity === SupportMessageEntity) {
          return {
            create: messageRepo.create,
            save: messageRepo.save,
          };
        }
        return {};
      },
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SupportService,
        {
          provide: DataSource,
          useValue: {
            transaction: async (fn: (m: typeof manager) => Promise<void>) =>
              fn(manager),
          },
        },
        {
          provide: getRepositoryToken(SupportConversationEntity),
          useValue: conversationRepo,
        },
        {
          provide: getRepositoryToken(SupportMessageEntity),
          useValue: messageRepo,
        },
        {
          provide: UserService,
          useValue: {
            findById: jest.fn(async (id: string) => ({
              id,
              loginId: `login-${id}`,
            })),
            getNicknameByUserId: jest.fn(async () => '닉네임'),
          },
        },
      ],
    }).compile();

    service = module.get(SupportService);
  });

  it('열린 세션이 있으면 재사용하고 메타를 갱신한다', async () => {
    seedOpenConversation(store);
    const result = await service.openOrResumeConversation(USER_ID, {
      topic: 'trade.progress',
      leafId: 'leaf-2',
      tradeId: 'trade-9',
      source: 'transaction-detail',
    });
    expect(result.id).toBe(CONV_ID);
    expect(result.topic).toBe('trade.progress');
    expect(result.tradeId).toBe('trade-9');
    expect(store.conversations.size).toBe(1);
  });

  it('열린 세션이 없으면 새로 만든다', async () => {
    const result = await service.openOrResumeConversation(USER_ID, {
      topic: 'account.login',
    });
    expect(result.status).toBe(SupportConversationStatus.OPEN);
    expect(result.opsStatus).toBe(SupportOpsStatus.QUEUED);
    expect(store.conversations.size).toBe(1);
  });

  it('내부메모는 사용자 목록에서 숨긴다', async () => {
    seedOpenConversation(store);
    store.messages.push(
      {
        id: 'm1',
        conversationId: CONV_ID,
        authorType: SupportMessageAuthorType.ADMIN,
        authorId: ADMIN_ID,
        body: '공개',
        isInternal: false,
        createdAt: new Date(),
      } as SupportMessageEntity,
      {
        id: 'm2',
        conversationId: CONV_ID,
        authorType: SupportMessageAuthorType.ADMIN,
        authorId: ADMIN_ID,
        body: '내부',
        isInternal: true,
        createdAt: new Date(),
      } as SupportMessageEntity,
    );
    const listed = await service.listMyMessages(USER_ID, CONV_ID, {
      page: 1,
      size: 20,
    });
    expect(listed.items).toHaveLength(1);
    expect(listed.items[0].body).toBe('공개');
  });

  it('비소유자는 상담에 접근할 수 없다', async () => {
    seedOpenConversation(store);
    await expect(
      service.getMyConversation('other', CONV_ID),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('미배정 관리자 공개메시지는 409', async () => {
    seedOpenConversation(store);
    await expect(
      service.postAdminMessage(ADMIN_ID, CONV_ID, {
        body: '안녕하세요',
        isInternal: false,
      }),
    ).rejects.toMatchObject({
      response: { code: 'SUPPORT_NOT_ASSIGNED' },
    });
  });

  it('미배정이어도 내부 메모는 가능하다', async () => {
    seedOpenConversation(store);
    const msg = await service.postAdminMessage(ADMIN_ID, CONV_ID, {
      body: '메모',
      isInternal: true,
    });
    expect(msg.isInternal).toBe(true);
    expect(msg.body).toBe('메모');
  });

  it('배정 후 공개 메시지를 보내고 close는 Trade를 건드리지 않는다', async () => {
    seedOpenConversation(store);
    await service.assign(ADMIN_ID, CONV_ID, ADMIN_ID);
    const assigned = store.conversations.get(CONV_ID)!;
    expect(assigned.status).toBe(SupportConversationStatus.ASSIGNED);
    expect(assigned.assigneeAdminId).toBe(ADMIN_ID);

    await service.postAdminMessage(ADMIN_ID, CONV_ID, {
      body: '안내드립니다',
      isInternal: false,
    });
    expect(store.conversations.get(CONV_ID)!.status).toBe(
      SupportConversationStatus.WAITING_USER,
    );

    await service.close(CONV_ID);
    const closed = store.conversations.get(CONV_ID)!;
    expect(closed.status).toBe(SupportConversationStatus.CLOSED);
    expect(closed.opsStatus).toBe(SupportOpsStatus.DONE);
    expect(closed.closedAt).toBeTruthy();
  });

  it('이미 배정된 상담에 assign하면 409', async () => {
    const row = seedOpenConversation(store);
    row.assigneeAdminId = ADMIN_ID;
    row.status = SupportConversationStatus.ASSIGNED;
    await expect(
      service.assign(ADMIN_ID, CONV_ID, 'admin-2'),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('DISPUTE escalate에 disputeId가 없으면 409', async () => {
    seedOpenConversation(store);
    await expect(
      service.escalate(CONV_ID, { target: SupportEscalatedTo.DISPUTE }),
    ).rejects.toMatchObject({
      response: { code: 'SUPPORT_ESCALATE_DISPUTE_REQUIRED' },
    });
  });

  it('escalate는 ESCALATED로만 두고 CLOSED하지 않는다', async () => {
    seedOpenConversation(store);
    await service.escalate(CONV_ID, {
      target: SupportEscalatedTo.DISPUTE,
      disputeId: 'dispute-1',
    });
    const row = store.conversations.get(CONV_ID)!;
    expect(row.status).toBe(SupportConversationStatus.ESCALATED);
    expect(row.escalatedDisputeId).toBe('dispute-1');
    expect(row.closedAt).toBeNull();
  });
});
