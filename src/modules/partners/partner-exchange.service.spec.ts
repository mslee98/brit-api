import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { DataSource, EntityManager, Repository } from 'typeorm';

import { CoinService } from '../coins/coin.service';
import { CoinLedgerEntryType } from '../coins/domain/enums/coin-ledger-entry-type.enum';
import { CoinSourceType } from '../coins/domain/enums/coin-source-type.enum';
import { UserStatus } from '../users/domain/enums/user-status.enum';
import { UserService } from '../users/user.service';
import { FeeRoundingRule } from './domain/enums/fee-rounding-rule.enum';
import { FeeSettlementCycle } from './domain/enums/fee-settlement-cycle.enum';
import { PartnerCoinLedgerEntryType } from './domain/enums/partner-coin-ledger-entry-type.enum';
import { PartnerExchangeStatus } from './domain/enums/partner-exchange-status.enum';
import { PartnerExchangeType } from './domain/enums/partner-exchange-type.enum';
import { PartnerFeeAccrualStatus } from './domain/enums/partner-fee-accrual-status.enum';
import { PartnerFeeTarget } from './domain/enums/partner-fee-target.enum';
import { PartnerStatus } from './domain/enums/partner-status.enum';
import { UserPartnerLinkStatus } from './domain/enums/user-partner-link-status.enum';
import { PartnerPaymentIntentStatus } from './domain/enums/partner-payment-intent-status.enum';
import { PartnerAssetEntity } from './infrastructure/entities/partner-asset.entity';
import { PartnerExchangeJobStatus } from './domain/enums/partner-exchange-job-status.enum';
import { PartnerExchangeJobType } from './domain/enums/partner-exchange-job-type.enum';
import { PartnerExchangeCoinLotEntity } from './infrastructure/entities/partner-exchange-coin-lot.entity';
import { PartnerExchangeEntity } from './infrastructure/entities/partner-exchange.entity';
import { PartnerExchangeJobEntity } from './infrastructure/entities/partner-exchange-job.entity';
import { PartnerFeeAccrualEntity } from './infrastructure/entities/partner-fee-accrual.entity';
import { PartnerFeePolicyEntity } from './infrastructure/entities/partner-fee-policy.entity';
import { PartnerPaymentIntentEntity } from './infrastructure/entities/partner-payment-intent.entity';
import { PartnerEntity } from './infrastructure/entities/partner.entity';
import { UserPartnerLinkEntity } from './infrastructure/entities/user-partner-link.entity';
import { PartnerCoinService } from './partner-coin.service';
import { PartnerExchangeJobsService } from './partner-exchange-jobs.service';
import { PartnerExchangeService } from './partner-exchange.service';
import { PartnerFeePoliciesService } from './partner-fee-policies.service';

/**
 * 사용자 MS 보유 → CHARGE(업체 입금) → REDEEM(환전) 시나리오.
 * CoinService / PartnerCoinService는 mock, 전환·수수료 오케스트레이션을 검증한다.
 */
describe('PartnerExchangeService flow', () => {
  const partnerId = 'partner-1';
  const userId = 'user-1';
  const linkId = 'link-1';
  const assetId = 'asset-1';
  const policyId = 'policy-1';
  const clientId = 'client-1';

  let service: PartnerExchangeService;
  let coinService: jest.Mocked<
    Pick<
      CoinService,
      'debitNonSellable' | 'creditSellable' | 'lockNonSellableInTransaction'
    >
  >;
  let exchangeLots: PartnerExchangeCoinLotEntity[];
  let exchangeJobs: PartnerExchangeJobEntity[];
  let partnerCoinService: jest.Mocked<
    Pick<
      PartnerCoinService,
      | 'creditAvailable'
      | 'debitAvailable'
      | 'reserve'
      | 'releaseReserve'
      | 'consumeReserve'
    >
  >;
  let userService: { findById: jest.Mock };

  let partners: Map<string, PartnerEntity>;
  let assets: Map<string, PartnerAssetEntity>;
  let links: Map<string, UserPartnerLinkEntity>;
  let exchanges: Map<string, PartnerExchangeEntity>;
  let intents: Map<string, PartnerPaymentIntentEntity>;
  let accruals: PartnerFeeAccrualEntity[];
  let feePolicy: PartnerFeePolicyEntity;

  function seedPartnerWorld() {
    partners.set(partnerId, {
      id: partnerId,
      code: 'SHOP_A',
      name: '에이샵',
      status: PartnerStatus.ACTIVE,
    } as PartnerEntity);

    assets.set(assetId, {
      id: assetId,
      partnerId,
      assetCode: 'POINT',
      assetName: '샵 포인트',
      assetType: 'POINT',
      isActive: true,
      createdAt: new Date(),
    } as PartnerAssetEntity);

    const partner = partners.get(partnerId)!;
    links.set(linkId, {
      id: linkId,
      partnerId,
      userId,
      partnerUserKey: 'A-123',
      status: UserPartnerLinkStatus.ACTIVE,
      linkedAt: new Date('2024-01-01T00:00:00.000Z'),
      partner,
    } as UserPartnerLinkEntity);

    feePolicy = {
      id: policyId,
      partnerId,
      feeTarget: PartnerFeeTarget.ALL,
      feeRateBps: 70,
      fixedFeeAmount: '0',
      roundingRule: FeeRoundingRule.FLOOR,
      settlementCycle: FeeSettlementCycle.WEEKLY,
      settlementWeekday: 1,
      paymentDueDays: 3,
      effectiveFrom: new Date('2020-01-01T00:00:00.000Z'),
      effectiveTo: null,
      isActive: true,
      createdByUserId: 'admin-1',
      createdAt: new Date(),
      updatedAt: new Date(),
    } as PartnerFeePolicyEntity;
  }

  function makeRepo<T extends { id?: string }>(
    store: Map<string, T> | T[],
  ): Partial<Repository<T>> {
    // 테스트용 인메모리 mock: TypeORM 오버로드를 다 맞추지 않으므로 한 번에 캐스팅한다.
    return {
      create: (data: Partial<T>) => ({ ...data }) as T,
      save: async (entity: T | T[]) => {
        const item = Array.isArray(entity) ? entity[0] : entity;
        if (!item.id) {
          item.id = `id-${Math.random().toString(36).slice(2, 8)}`;
        }
        if (Array.isArray(store)) {
          store.push(item);
        } else {
          store.set(item.id!, item);
        }
        return item;
      },
      findOne: async (options: {
        where?: Record<string, unknown> | Record<string, unknown>[];
        order?: unknown;
        lock?: unknown;
        relations?: unknown;
      }) => {
        const where = options.where ?? {};
        const matchers = Array.isArray(where) ? where : [where];
        const values = Array.isArray(store)
          ? store
          : Array.from(store.values());
        return (
          values.find((row) =>
            matchers.some((clause) =>
              Object.entries(clause).every(
                ([k, v]) => (row as unknown as Record<string, unknown>)[k] === v,
              ),
            ),
          ) ?? null
        );
      },
      find: async (options: {
        where?: Record<string, unknown> | Record<string, unknown>[];
        order?: unknown;
        relations?: unknown;
      }) => {
        const where = options.where ?? {};
        const matchers = Array.isArray(where) ? where : [where];
        const values = Array.isArray(store)
          ? store
          : Array.from(store.values());
        return values.filter((row) =>
          matchers.some((clause) =>
            Object.entries(clause).every(
              ([k, v]) => (row as unknown as Record<string, unknown>)[k] === v,
            ),
          ),
        );
      },
    } as unknown as Partial<Repository<T>>;
  }

  beforeEach(async () => {
    partners = new Map();
    assets = new Map();
    links = new Map();
    exchanges = new Map();
    intents = new Map();
    accruals = [];
    exchangeLots = [];
    exchangeJobs = [];
    seedPartnerWorld();

    coinService = {
      debitNonSellable: jest.fn().mockResolvedValue(undefined),
      creditSellable: jest.fn().mockResolvedValue(undefined),
      lockNonSellableInTransaction: jest.fn().mockResolvedValue([
        { coinLotId: 'lot-1', lockedAmount: '10000' },
      ]),
    };
    partnerCoinService = {
      creditAvailable: jest.fn().mockResolvedValue(undefined),
      debitAvailable: jest.fn().mockResolvedValue(undefined),
      reserve: jest.fn().mockResolvedValue(undefined),
      releaseReserve: jest.fn().mockResolvedValue(undefined),
      consumeReserve: jest.fn().mockResolvedValue(undefined),
    };

    const exchangeRepo = makeRepo(exchanges) as Repository<PartnerExchangeEntity>;
    const originalExchangeSave = exchangeRepo.save!.bind(exchangeRepo);
    exchangeRepo.save = (async (entity: PartnerExchangeEntity) => {
      const saved = await originalExchangeSave(entity);
      exchanges.set(saved.id, { ...saved });
      return saved;
    }) as typeof exchangeRepo.save;

    const accrualRepo = {
      create: (data: Partial<PartnerFeeAccrualEntity>) =>
        ({ ...data }) as PartnerFeeAccrualEntity,
      save: async (entity: PartnerFeeAccrualEntity) => {
        if (!entity.id) entity.id = `accrual-${accruals.length + 1}`;
        accruals.push({ ...entity });
        return entity;
      },
    };

    const lotRepo = {
      create: (data: Partial<PartnerExchangeCoinLotEntity>) =>
        ({ ...data }) as PartnerExchangeCoinLotEntity,
      save: async (entity: PartnerExchangeCoinLotEntity) => {
        if (!entity.id) entity.id = `ex-lot-${exchangeLots.length + 1}`;
        exchangeLots.push({ ...entity });
        return entity;
      },
    };

    const jobRepo = {
      create: (data: Partial<PartnerExchangeJobEntity>) =>
        ({ ...data }) as PartnerExchangeJobEntity,
      save: async (entity: PartnerExchangeJobEntity) => {
        if (!entity.id) entity.id = `ex-job-${exchangeJobs.length + 1}`;
        exchangeJobs.push({ ...entity });
        return entity;
      },
      findOne: async (options: {
        where?: Record<string, unknown>;
        lock?: unknown;
      }) => {
        const where = options.where ?? {};
        return (
          exchangeJobs.find((row) =>
            Object.entries(where).every(
              ([k, v]) => (row as unknown as Record<string, unknown>)[k] === v,
            ),
          ) ?? null
        );
      },
    };

    const manager = {
      getRepository: (entity: unknown) => {
        if (entity === PartnerExchangeEntity) return exchangeRepo;
        if (entity === PartnerFeeAccrualEntity) return accrualRepo;
        if (entity === PartnerExchangeCoinLotEntity) return lotRepo;
        if (entity === PartnerExchangeJobEntity) return jobRepo;
        throw new Error(`unexpected repo ${String(entity)}`);
      },
    } as unknown as EntityManager;

    const enqueueJob = (
      jobType: PartnerExchangeJobType,
    ) =>
      jest.fn().mockImplementation(
        async (
          m: EntityManager,
          partnerExchangeId: string,
          now: Date = new Date(),
        ) => {
          const repo = m.getRepository(
            PartnerExchangeJobEntity,
          ) as typeof jobRepo;
          const existing = await repo.findOne({
            where: { partnerExchangeId },
          });
          if (existing) return existing;
          return repo.save(
            repo.create({
              partnerExchangeId,
              jobType,
              status: PartnerExchangeJobStatus.PENDING,
              attemptCount: 0,
              nextRunAt: now,
              lockedBy: null,
              leaseExpiresAt: null,
              fenceToken: '0',
              lastErrorCode: null,
              completedAt: null,
            }),
          );
        },
      );

    const partnerExchangeJobsService = {
      enqueueCreditJobInTransaction: enqueueJob(PartnerExchangeJobType.CREDIT),
      enqueueDebitJobInTransaction: enqueueJob(PartnerExchangeJobType.DEBIT),
      ensureCreditJob: jest.fn().mockResolvedValue(undefined),
      ensureDebitJob: jest.fn().mockResolvedValue(undefined),
    };

    const dataSource = {
      transaction: async <T>(fn: (m: EntityManager) => Promise<T>) =>
        fn(manager),
    } as unknown as DataSource;

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PartnerExchangeService,
        { provide: CoinService, useValue: coinService },
        { provide: PartnerCoinService, useValue: partnerCoinService },
        {
          provide: PartnerFeePoliciesService,
          useValue: {
            findApplicableActivePolicy: jest
              .fn()
              .mockImplementation(async () => feePolicy),
          },
        },
        {
          provide: UserService,
          useValue: (userService = {
            findById: jest.fn().mockResolvedValue({
              id: userId,
              status: UserStatus.ACTIVE,
              loginId: 'user1',
            }),
          }),
        },
        { provide: DataSource, useValue: dataSource },
        {
          provide: PartnerExchangeJobsService,
          useValue: partnerExchangeJobsService,
        },
        {
          provide: getRepositoryToken(PartnerEntity),
          useValue: makeRepo(partners),
        },
        {
          provide: getRepositoryToken(PartnerAssetEntity),
          useValue: {
            ...makeRepo(assets),
            findOne: async (options: {
              where?: Record<string, unknown>;
              order?: unknown;
            }) => {
              const where = options.where ?? {};
              return (
                Array.from(assets.values()).find((row) =>
                  Object.entries(where).every(
                    ([k, v]) => (row as unknown as Record<string, unknown>)[k] === v,
                  ),
                ) ?? null
              );
            },
          },
        },
        {
          provide: getRepositoryToken(PartnerExchangeEntity),
          useValue: exchangeRepo,
        },
        {
          provide: getRepositoryToken(UserPartnerLinkEntity),
          useValue: makeRepo(links),
        },
        {
          provide: getRepositoryToken(PartnerPaymentIntentEntity),
          useValue: makeRepo(intents),
        },
      ],
    }).compile();

    service = module.get(PartnerExchangeService);
  });

  it('CHARGE then REDEEM: 사용자 MS → 업체 입금 → 환전 + 수수료 스냅샷', async () => {
    const charge = await service.charge(partnerId, clientId, {
      idempotencyKey: 'idem-charge-1',
      partnerUserKey: 'A-123',
      amount: '50000',
    });

    expect(charge.status).toBe(PartnerExchangeStatus.COMPLETED);
    expect(charge.exchangeType).toBe(PartnerExchangeType.CHARGE);
    expect(charge.amount).toBe('50000');
    expect(coinService.debitNonSellable).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        userId,
        amount: '50000',
        entryType: CoinLedgerEntryType.PARTNER_CHARGE_DEBIT,
      }),
    );
    expect(partnerCoinService.creditAvailable).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        partnerId,
        amount: '50000',
        entryType: PartnerCoinLedgerEntryType.CHARGE_CREDIT,
      }),
    );
    expect(accruals).toHaveLength(1);
    expect(accruals[0]).toMatchObject({
      exchangeType: PartnerExchangeType.CHARGE,
      grossAmount: '50000',
      feeRateBps: 70,
      percentageFeeAmount: '350',
      totalFeeAmount: '350',
      status: PartnerFeeAccrualStatus.ACCRUED,
    });

    const redeem = await service.redeem(partnerId, clientId, {
      idempotencyKey: 'idem-redeem-1',
      partnerUserKey: 'A-123',
      amount: '20000',
    });

    expect(redeem.status).toBe(PartnerExchangeStatus.COMPLETED);
    expect(redeem.exchangeType).toBe(PartnerExchangeType.REDEEM);
    expect(partnerCoinService.debitAvailable).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        partnerId,
        amount: '20000',
        entryType: PartnerCoinLedgerEntryType.REDEEM_DEBIT,
      }),
    );
    expect(coinService.creditSellable).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        userId,
        amount: '20000',
        sourceType: CoinSourceType.PARTNER_REDEEM,
        entryType: CoinLedgerEntryType.PARTNER_REDEEM_CREDIT,
        isSellable: true,
      }),
    );
    expect(accruals).toHaveLength(2);
    expect(accruals[1]).toMatchObject({
      exchangeType: PartnerExchangeType.REDEEM,
      grossAmount: '20000',
      percentageFeeAmount: '140',
      totalFeeAmount: '140',
    });

    // 호출 순서: CHARGE 사용자 차감 → 업체 입금, REDEEM 업체 차감 → 사용자 지급
    expect(coinService.debitNonSellable.mock.invocationCallOrder[0]).toBeLessThan(
      partnerCoinService.creditAvailable.mock.invocationCallOrder[0],
    );
    expect(
      partnerCoinService.debitAvailable.mock.invocationCallOrder[0],
    ).toBeLessThan(coinService.creditSellable.mock.invocationCallOrder[0]);
  });

  it('beginChargeLock: ASSET_LOCKED + lot rows + CREDIT job, 업체 credit/수수료 없음', async () => {
    const locked = await service.beginChargeLock(partnerId, clientId, {
      idempotencyKey: 'intent:lock-1',
      partnerUserKey: 'A-123',
      amount: '10000',
    });

    expect(locked.status).toBe(PartnerExchangeStatus.ASSET_LOCKED);
    expect(locked.exchangeType).toBe(PartnerExchangeType.CHARGE);
    expect(coinService.lockNonSellableInTransaction).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        userId,
        amount: '10000',
        referenceType: 'PARTNER_EXCHANGE',
        referenceId: locked.id,
      }),
    );
    expect(exchangeLots).toHaveLength(1);
    expect(exchangeLots[0]).toMatchObject({
      partnerExchangeId: locked.id,
      coinLotId: 'lot-1',
      lockedAmount: '10000',
      remainingLockedAmount: '10000',
    });
    expect(exchangeJobs).toHaveLength(1);
    expect(exchangeJobs[0]).toMatchObject({
      partnerExchangeId: locked.id,
      jobType: PartnerExchangeJobType.CREDIT,
      status: PartnerExchangeJobStatus.PENDING,
    });
    expect(coinService.debitNonSellable).not.toHaveBeenCalled();
    expect(partnerCoinService.creditAvailable).not.toHaveBeenCalled();
    expect(accruals).toHaveLength(0);
  });

  it('beginChargeLock 멱등: 동일 키는 잠금 재호출 없음', async () => {
    const first = await service.beginChargeLock(partnerId, clientId, {
      idempotencyKey: 'intent:lock-idem',
      partnerUserKey: 'A-123',
      amount: '10000',
    });
    coinService.lockNonSellableInTransaction.mockClear();

    const second = await service.beginChargeLock(partnerId, clientId, {
      idempotencyKey: 'intent:lock-idem',
      partnerUserKey: 'A-123',
      amount: '10000',
    });

    expect(second.id).toBe(first.id);
    expect(second.status).toBe(PartnerExchangeStatus.ASSET_LOCKED);
    expect(coinService.lockNonSellableInTransaction).not.toHaveBeenCalled();
  });

  it('beginRedeemHold: ASSET_LOCKED + reserve + DEBIT job, MS/수수료 없음', async () => {
    const held = await service.beginRedeemHold(partnerId, clientId, {
      idempotencyKey: 'intent:redeem-1',
      partnerUserKey: 'A-123',
      amount: '10000',
    });

    expect(held.status).toBe(PartnerExchangeStatus.ASSET_LOCKED);
    expect(held.exchangeType).toBe(PartnerExchangeType.REDEEM);
    expect(partnerCoinService.reserve).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        partnerId,
        amount: '10000',
        referenceType: 'PARTNER_EXCHANGE',
        referenceId: held.id,
      }),
    );
    expect(exchangeLots).toHaveLength(0);
    expect(exchangeJobs).toHaveLength(1);
    expect(exchangeJobs[0]).toMatchObject({
      partnerExchangeId: held.id,
      jobType: PartnerExchangeJobType.DEBIT,
      status: PartnerExchangeJobStatus.PENDING,
    });
    expect(coinService.lockNonSellableInTransaction).not.toHaveBeenCalled();
    expect(coinService.creditSellable).not.toHaveBeenCalled();
    expect(partnerCoinService.debitAvailable).not.toHaveBeenCalled();
    expect(partnerCoinService.consumeReserve).not.toHaveBeenCalled();
    expect(accruals).toHaveLength(0);
  });

  it('beginRedeemHold 멱등: 동일 키는 reserve 재호출 없음', async () => {
    const first = await service.beginRedeemHold(partnerId, clientId, {
      idempotencyKey: 'intent:redeem-idem',
      partnerUserKey: 'A-123',
      amount: '10000',
    });
    partnerCoinService.reserve.mockClear();

    const second = await service.beginRedeemHold(partnerId, clientId, {
      idempotencyKey: 'intent:redeem-idem',
      partnerUserKey: 'A-123',
      amount: '10000',
    });

    expect(second.id).toBe(first.id);
    expect(second.status).toBe(PartnerExchangeStatus.ASSET_LOCKED);
    expect(partnerCoinService.reserve).not.toHaveBeenCalled();
  });

  it('동일 idempotencyKey CHARGE는 기존 결과를 반환하고 원장을 다시 건드리지 않는다', async () => {
    const first = await service.charge(partnerId, clientId, {
      idempotencyKey: 'idem-same',
      partnerUserKey: 'A-123',
      amount: '10000',
    });
    coinService.debitNonSellable.mockClear();
    partnerCoinService.creditAvailable.mockClear();

    const second = await service.charge(partnerId, clientId, {
      idempotencyKey: 'idem-same',
      partnerUserKey: 'A-123',
      amount: '10000',
    });

    expect(second.id).toBe(first.id);
    expect(coinService.debitNonSellable).not.toHaveBeenCalled();
    expect(partnerCoinService.creditAvailable).not.toHaveBeenCalled();
  });

  it('동일 idempotencyKey에 다른 금액이면 conflict', async () => {
    await service.charge(partnerId, clientId, {
      idempotencyKey: 'idem-conflict',
      partnerUserKey: 'A-123',
      amount: '10000',
    });

    await expect(
      service.charge(partnerId, clientId, {
        idempotencyKey: 'idem-conflict',
        partnerUserKey: 'A-123',
        amount: '20000',
      }),
    ).rejects.toMatchObject({
      response: { code: 'PARTNER_EXCHANGE_IDEMPOTENCY_CONFLICT' },
    });
  });

  it('ACTIVE가 아닌 사용자는 CHARGE를 거절한다', async () => {
    userService.findById.mockResolvedValueOnce({
      id: userId,
      status: UserStatus.SUSPENDED,
      loginId: 'user1',
    });

    await expect(
      service.charge(partnerId, clientId, {
        idempotencyKey: 'idem-inactive',
        partnerUserKey: 'A-123',
        amount: '10000',
      }),
    ).rejects.toMatchObject({
      response: { code: 'PARTNER_EXCHANGE_USER_NOT_ACTIVE' },
    });
    expect(coinService.debitNonSellable).not.toHaveBeenCalled();
  });

  it('동일 idempotencyKey에 다른 회원 키면 conflict', async () => {
    await service.charge(partnerId, clientId, {
      idempotencyKey: 'idem-other-key',
      partnerUserKey: 'A-123',
      amount: '10000',
    });

    links.set('link-2', {
      id: 'link-2',
      partnerId,
      userId: 'user-2',
      partnerUserKey: 'B-456',
      status: UserPartnerLinkStatus.ACTIVE,
    } as UserPartnerLinkEntity);

    userService.findById.mockResolvedValue({
      id: 'user-2',
      status: UserStatus.ACTIVE,
      loginId: 'user2',
    });

    await expect(
      service.charge(partnerId, clientId, {
        idempotencyKey: 'idem-other-key',
        partnerUserKey: 'B-456',
        amount: '10000',
      }),
    ).rejects.toMatchObject({
      response: { code: 'PARTNER_EXCHANGE_IDEMPOTENCY_CONFLICT' },
    });
  });

  describe('POL-LINK-001 업체별 1:1 연결', () => {
    it('같은 사용자·같은 회원 키는 기존 연결을 그대로 반환한다', async () => {
      const link = await service.linkUser(partnerId, {
        userId,
        partnerUserKey: ' A-123 ',
      });
      expect(link.id).toBe(linkId);
      expect(links.size).toBe(1);
    });

    it('같은 업체의 다른 회원 키로 연결하면 거절한다', async () => {
      await expect(
        service.linkUser(partnerId, { userId, partnerUserKey: 'A-999' }),
      ).rejects.toMatchObject({
        response: { code: 'PARTNER_USER_ALREADY_LINKED' },
      });
      expect(links.size).toBe(1);
    });

    it('다른 BRIT 사용자에게 연결된 회원 키는 거절한다', async () => {
      await expect(
        service.linkUser(partnerId, {
          userId: 'user-2',
          partnerUserKey: 'A-123',
        }),
      ).rejects.toMatchObject({
        response: { code: 'PARTNER_USER_LINK_ALREADY_EXISTS' },
      });
    });

    it('다른 업체와는 추가로 연결할 수 있다', async () => {
      partners.set('partner-2', {
        id: 'partner-2',
        code: 'SHOP_B',
        name: '비샵',
        status: PartnerStatus.ACTIVE,
      } as PartnerEntity);

      const link = await service.linkUser('partner-2', {
        userId,
        partnerUserKey: 'A-123',
      });
      expect(link.partnerId).toBe('partner-2');
      expect(links.size).toBe(2);
    });

    it('해제 후 다른 회원 키로 신규 연결하고, 기존 행은 UNLINKED로 남는다', async () => {
      await service.charge(partnerId, clientId, {
        idempotencyKey: 'idem-before-unlink',
        partnerUserKey: 'A-123',
        amount: '10000',
      });

      const unlinked = await service.unlinkUser(partnerId, linkId);
      expect(unlinked.status).toBe(UserPartnerLinkStatus.UNLINKED);
      expect(unlinked.unlinkedAt).toBeInstanceOf(Date);

      await expect(
        service.charge(partnerId, clientId, {
          idempotencyKey: 'idem-after-unlink',
          partnerUserKey: 'A-123',
          amount: '10000',
        }),
      ).rejects.toMatchObject({
        response: { code: 'PARTNER_USER_LINK_NOT_FOUND' },
      });

      const relinked = await service.linkUser(partnerId, {
        userId,
        partnerUserKey: 'A-999',
      });
      expect(relinked.id).not.toBe(linkId);
      expect(links.get(linkId)?.status).toBe(UserPartnerLinkStatus.UNLINKED);

      const history = Array.from(exchanges.values());
      expect(history).toHaveLength(1);
      expect(history[0].userPartnerLinkId).toBe(linkId);
    });

    it('이미 해제된 연결을 다시 해제해도 그대로 반환한다', async () => {
      await service.unlinkUser(partnerId, linkId);
      const again = await service.unlinkUser(partnerId, linkId);
      expect(again.status).toBe(UserPartnerLinkStatus.UNLINKED);
    });

    it('B2: 내 ACTIVE 연결을 목록으로 보고 본인 연결만 해제한다', async () => {
      const listed = await service.listLinksForUser(userId);
      expect(listed).toEqual([
        expect.objectContaining({
          linkId,
          partnerName: '에이샵',
          partnerCode: 'SHOP_A',
          partnerUserKeyMasked: 'A-**3',
          status: UserPartnerLinkStatus.ACTIVE,
        }),
      ]);

      await expect(
        service.unlinkForUser('user-other', linkId),
      ).rejects.toMatchObject({
        response: { code: 'PARTNER_USER_LINK_NOT_FOUND' },
      });

      const revoked = await service.unlinkForUser(userId, linkId);
      expect(revoked.status).toBe(UserPartnerLinkStatus.UNLINKED);
      expect(await service.listLinksForUser(userId)).toEqual([]);
    });

    it('Admin: 사용자 기준 ACTIVE+UNLINKED를 마스킹해 반환한다', async () => {
      await service.unlinkUser(partnerId, linkId);
      const listed = await service.listLinksForAdminByUser(userId);
      expect(listed).toHaveLength(1);
      expect(listed[0]).toMatchObject({
        linkId,
        userId,
        partnerId,
        partnerName: '에이샵',
        partnerCode: 'SHOP_A',
        partnerUserKeyMasked: 'A-**3',
        status: UserPartnerLinkStatus.UNLINKED,
        unlinkedAt: expect.any(String),
      });
    });

    it('Admin: 업체 기준 목록에 사용자 요약을 붙인다', async () => {
      const link = links.get(linkId)!;
      link.user = {
        id: userId,
        loginId: 'minsu_park',
        profile: { name: '박민수' },
      } as UserPartnerLinkEntity['user'];

      const listed = await service.listLinksForAdminByPartner(partnerId);
      expect(listed).toEqual([
        expect.objectContaining({
          linkId,
          userId,
          userLoginId: 'minsu_park',
          userName: '박민수',
          partnerUserKeyMasked: 'A-**3',
          status: UserPartnerLinkStatus.ACTIVE,
          unlinkedAt: null,
        }),
      ]);
    });

    it('Admin: 연결 없으면 빈 배열, 없는 업체는 notFound', async () => {
      expect(await service.listLinksForAdminByUser('user-none')).toEqual([]);
      await expect(
        service.listLinksForAdminByPartner('partner-missing'),
      ).rejects.toMatchObject({
        response: { code: 'PARTNER_NOT_FOUND' },
      });
    });

    it('B2: PAYMENT_PROCESSING Intent가 있으면 연결 해제를 거절한다', async () => {
      intents.set('intent-1', {
        id: 'intent-1',
        partnerId,
        authorizedUserId: userId,
        status: PartnerPaymentIntentStatus.PAYMENT_PROCESSING,
      } as PartnerPaymentIntentEntity);

      await expect(service.unlinkForUser(userId, linkId)).rejects.toMatchObject(
        {
          response: { code: 'PARTNER_LINK_REVOKE_BLOCKED_IN_FLIGHT' },
        },
      );
      expect(links.get(linkId)?.status).toBe(UserPartnerLinkStatus.ACTIVE);
    });

    it('B2: 진행 중 Exchange가 있으면 연결 해제를 거절한다', async () => {
      exchanges.set('ex-inflight', {
        id: 'ex-inflight',
        partnerId,
        userId,
        status: PartnerExchangeStatus.PARTNER_PROCESSING,
      } as PartnerExchangeEntity);

      await expect(service.unlinkForUser(userId, linkId)).rejects.toMatchObject(
        {
          response: { code: 'PARTNER_LINK_REVOKE_BLOCKED_IN_FLIGHT' },
        },
      );
      expect(links.get(linkId)?.status).toBe(UserPartnerLinkStatus.ACTIVE);
    });

    it('B2: 완료 Exchange가 많아도 진행 중 건을 놓치지 않는다', async () => {
      for (let i = 0; i < 60; i += 1) {
        exchanges.set(`ex-done-${i}`, {
          id: `ex-done-${i}`,
          partnerId,
          userId,
          status: PartnerExchangeStatus.COMPLETED,
        } as PartnerExchangeEntity);
      }
      exchanges.set('ex-locked', {
        id: 'ex-locked',
        partnerId,
        userId,
        status: PartnerExchangeStatus.ASSET_LOCKED,
      } as PartnerExchangeEntity);

      await expect(service.unlinkForUser(userId, linkId)).rejects.toMatchObject(
        {
          response: { code: 'PARTNER_LINK_REVOKE_BLOCKED_IN_FLIGHT' },
        },
      );
    });

    it('Partner: partnerUserKey로 ACTIVE|NONE 연결 상태를 조회한다', async () => {
      const active = await service.getLinkByPartnerUserKey(partnerId, 'A-123');
      expect(active).toEqual({
        status: 'ACTIVE',
        linkId,
        partnerUserKey: 'A-123',
        linkedAt: expect.any(String),
      });

      await service.unlinkForUser(userId, linkId);
      const none = await service.getLinkByPartnerUserKey(partnerId, 'A-123');
      expect(none).toEqual({
        status: 'NONE',
        linkId: null,
        partnerUserKey: 'A-123',
        linkedAt: null,
      });
    });
  });
});
