import { CoinLedgerEntryType } from '../coins/domain/enums/coin-ledger-entry-type.enum';
import { CoinSourceType } from '../coins/domain/enums/coin-source-type.enum';
import { PartnerCoinLedgerEntryType } from './domain/enums/partner-coin-ledger-entry-type.enum';
import { PartnerExchangeAttemptResult } from './domain/enums/partner-exchange-attempt-result.enum';
import { PartnerExchangeAttemptType } from './domain/enums/partner-exchange-attempt-type.enum';
import { PartnerExchangeStatus } from './domain/enums/partner-exchange-status.enum';
import { PartnerExchangeType } from './domain/enums/partner-exchange-type.enum';
import { PartnerExternalResultStatus } from './domain/enums/partner-external-result-status.enum';
import { PartnerFeeAccrualStatus } from './domain/enums/partner-fee-accrual-status.enum';
import { PartnerPaymentIntentStatus } from './domain/enums/partner-payment-intent-status.enum';
import { PartnerChargeSettlementService } from './partner-charge-settlement.service';

describe('PartnerChargeSettlementService', () => {
  const exchangeId = 'ex-1';
  const partnerId = 'partner-1';
  const userId = 'user-1';

  function baseRedeemExchange(
    overrides: Record<string, unknown> = {},
  ): Record<string, unknown> {
    return {
      id: exchangeId,
      exchangeNumber: 'R-1',
      partnerId,
      userId,
      amount: '50000',
      exchangeType: PartnerExchangeType.REDEEM,
      status: PartnerExchangeStatus.PARTNER_PROCESSING,
      externalResultStatus: PartnerExternalResultStatus.SUCCEEDED,
      partnerTransactionId: 'ptx-1',
      completedAt: null,
      failedAt: null,
      failureCode: null,
      failureMessage: null,
      ...overrides,
    };
  }

  it('settleIfTerminal returns null for UNKNOWN', async () => {
    const exchangeRepository = {
      findOne: jest.fn().mockResolvedValue({
        id: exchangeId,
        status: PartnerExchangeStatus.PARTNER_PROCESSING,
        externalResultStatus: PartnerExternalResultStatus.UNKNOWN,
        exchangeType: PartnerExchangeType.CHARGE,
      }),
    };
    const service = new PartnerChargeSettlementService(
      exchangeRepository as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {
        transaction: jest.fn(),
      } as never,
    );

    await expect(service.settleIfTerminal(exchangeId)).resolves.toBeNull();
    expect(exchangeRepository.findOne).toHaveBeenCalled();
  });

  it('settleIfTerminal routes REDEEM SUCCEEDED to commitRedeem', async () => {
    const exchangeRepository = {
      findOne: jest.fn().mockResolvedValue(
        baseRedeemExchange({
          externalResultStatus: PartnerExternalResultStatus.SUCCEEDED,
        }),
      ),
    };
    const service = new PartnerChargeSettlementService(
      exchangeRepository as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      { transaction: jest.fn() } as never,
    );
    const commitRedeem = jest
      .spyOn(service, 'commitRedeem')
      .mockResolvedValue({
        exchangeId,
        status: PartnerExchangeStatus.COMPLETED,
        externalResultStatus: PartnerExternalResultStatus.SUCCEEDED,
        intentStatus: PartnerPaymentIntentStatus.COMPLETED,
        alreadySettled: false,
      });

    await service.settleIfTerminal(exchangeId);
    expect(commitRedeem).toHaveBeenCalledWith(exchangeId);
  });

  it('settleIfTerminal routes REDEEM FAILED to abortRedeem', async () => {
    const exchangeRepository = {
      findOne: jest.fn().mockResolvedValue(
        baseRedeemExchange({
          externalResultStatus: PartnerExternalResultStatus.FAILED,
        }),
      ),
    };
    const service = new PartnerChargeSettlementService(
      exchangeRepository as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      { transaction: jest.fn() } as never,
    );
    const abortRedeem = jest.spyOn(service, 'abortRedeem').mockResolvedValue({
      exchangeId,
      status: PartnerExchangeStatus.FAILED_CONFIRMED,
      externalResultStatus: PartnerExternalResultStatus.FAILED,
      intentStatus: PartnerPaymentIntentStatus.FAILED,
      alreadySettled: false,
    });

    await service.settleIfTerminal(exchangeId);
    expect(abortRedeem).toHaveBeenCalledWith(exchangeId);
  });

  describe('commitRedeem', () => {
    function buildCommitHarness(options: {
      exchange?: Record<string, unknown>;
      reserve?: { lockedDelta: string } | null;
      closed?: unknown | null;
      attempts?: Array<Record<string, unknown>>;
      intent?: Record<string, unknown> | null;
      feePolicy?: Record<string, unknown> | null;
      existingFee?: unknown | null;
    }) {
      const exchange = baseRedeemExchange(options.exchange);
      const repos: Record<string, { findOne: jest.Mock; find?: jest.Mock; save: jest.Mock; create: jest.Mock }> =
        {};

      const exchangeRepo = {
        findOne: jest.fn().mockResolvedValue(exchange),
        save: jest.fn(async (row: unknown) => row),
        create: jest.fn((row: unknown) => row),
      };
      repos['PartnerExchangeEntity'] = exchangeRepo;

      const ledgerFindOne = jest
        .fn()
        .mockResolvedValueOnce(
          options.reserve === undefined
            ? { lockedDelta: '50000' }
            : options.reserve,
        )
        .mockResolvedValueOnce(
          options.closed === undefined ? null : options.closed,
        );
      repos['PartnerCoinLedgerEntryEntity'] = {
        findOne: ledgerFindOne,
        save: jest.fn(),
        create: jest.fn((row: unknown) => row),
      };

      repos['PartnerExchangeAttemptEntity'] = {
        findOne: jest.fn(),
        find: jest.fn().mockResolvedValue(
          options.attempts ?? [
            {
              attemptType: PartnerExchangeAttemptType.DEBIT,
              partnerTransactionId: 'ptx-1',
              result: PartnerExchangeAttemptResult.SUCCEEDED,
              partnerStatus: PartnerExternalResultStatus.SUCCEEDED,
            },
          ],
        ),
        save: jest.fn(),
        create: jest.fn((row: unknown) => row),
      };

      const intent =
        options.intent === undefined
          ? {
              id: 'intent-1',
              feePolicyId: 'fee-1',
              feeAmount: '350',
              status: PartnerPaymentIntentStatus.PAYMENT_PROCESSING,
            }
          : options.intent;
      repos['PartnerPaymentIntentEntity'] = {
        findOne: jest.fn().mockResolvedValue(intent),
        save: jest.fn(async (row: unknown) => row),
        create: jest.fn((row: unknown) => row),
      };

      repos['PartnerFeeAccrualEntity'] = {
        findOne: jest
          .fn()
          .mockResolvedValue(
            options.existingFee === undefined ? null : options.existingFee,
          ),
        save: jest.fn(async (row: unknown) => row),
        create: jest.fn((row: unknown) => row),
      };

      const feePolicy =
        options.feePolicy === undefined
          ? {
              id: 'fee-1',
              feeRateBps: 70,
              fixedFeeAmount: '0',
              roundingRule: 'HALF_UP',
            }
          : options.feePolicy;
      repos['PartnerFeePolicyEntity'] = {
        findOne: jest.fn().mockResolvedValue(feePolicy),
        save: jest.fn(),
        create: jest.fn((row: unknown) => row),
      };

      repos['PartnerExchangeEventEntity'] = {
        findOne: jest.fn().mockResolvedValue(null),
        save: jest.fn(async (row: unknown) => ({ id: 'evt-1', ...row as object })),
        create: jest.fn((row: unknown) => row),
      };

      const entityName = (Entity: { name: string }) => Entity.name;
      const manager = {
        getRepository: jest.fn((Entity: { name: string }) => {
          const key = entityName(Entity);
          const repo = repos[key];
          if (!repo) {
            throw new Error(`unexpected repo ${key}`);
          }
          return repo;
        }),
      };

      const coinService = {
        creditSellable: jest.fn().mockResolvedValue(undefined),
      };
      const partnerCoinService = {
        consumeReserve: jest.fn().mockResolvedValue(undefined),
        releaseReserve: jest.fn().mockResolvedValue(undefined),
      };
      const webhookDeliveriesService = {
        enqueueForEventInTransaction: jest.fn().mockResolvedValue(undefined),
      };
      const dataSource = {
        transaction: jest.fn(async (fn: (m: typeof manager) => unknown) =>
          fn(manager),
        ),
      };

      const service = new PartnerChargeSettlementService(
        { findOne: jest.fn() } as never,
        coinService as never,
        partnerCoinService as never,
        {} as never,
        webhookDeliveriesService as never,
        dataSource as never,
      );

      return {
        service,
        exchange,
        exchangeRepo,
        coinService,
        partnerCoinService,
        webhookDeliveriesService,
        repos,
      };
    }

    it('consumes reserve, credits MS, accrues fee, completes intent', async () => {
      const {
        service,
        coinService,
        partnerCoinService,
        webhookDeliveriesService,
        exchange,
      } = buildCommitHarness({});

      const result = await service.commitRedeem(exchangeId);

      expect(result).toMatchObject({
        exchangeId,
        status: PartnerExchangeStatus.COMPLETED,
        alreadySettled: false,
        intentStatus: PartnerPaymentIntentStatus.COMPLETED,
      });
      expect(partnerCoinService.consumeReserve).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          partnerId,
          amount: '50000',
          entryType: PartnerCoinLedgerEntryType.REDEEM_RESERVE_CONSUME,
          referenceId: exchangeId,
        }),
      );
      expect(coinService.creditSellable).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          userId,
          amount: '50000',
          sourceType: CoinSourceType.PARTNER_REDEEM,
          entryType: CoinLedgerEntryType.PARTNER_REDEEM_CREDIT,
          referenceId: exchangeId,
        }),
      );
      expect(
        webhookDeliveriesService.enqueueForEventInTransaction,
      ).toHaveBeenCalled();
      expect(exchange.status).toBe(PartnerExchangeStatus.COMPLETED);
    });

    it('is idempotent when already COMPLETED', async () => {
      const { service, coinService, partnerCoinService } = buildCommitHarness({
        exchange: {
          status: PartnerExchangeStatus.COMPLETED,
        },
      });

      const result = await service.commitRedeem(exchangeId);

      expect(result.alreadySettled).toBe(true);
      expect(partnerCoinService.consumeReserve).not.toHaveBeenCalled();
      expect(coinService.creditSellable).not.toHaveBeenCalled();
    });

    it('marks RECON when reserve ledger is missing (does not steal locked)', async () => {
      const { service, coinService, partnerCoinService, exchange } =
        buildCommitHarness({
          reserve: null,
        });

      const result = await service.commitRedeem(exchangeId);

      expect(result.status).toBe(
        PartnerExchangeStatus.RECONCILIATION_REQUIRED,
      );
      expect(partnerCoinService.consumeReserve).not.toHaveBeenCalled();
      expect(coinService.creditSellable).not.toHaveBeenCalled();
      expect(exchange.status).toBe(
        PartnerExchangeStatus.RECONCILIATION_REQUIRED,
      );
    });

    it('marks RECON when debit evidence does not match', async () => {
      const { service, partnerCoinService } = buildCommitHarness({
        attempts: [
          {
            attemptType: PartnerExchangeAttemptType.DEBIT,
            partnerTransactionId: 'other-tx',
            result: PartnerExchangeAttemptResult.SUCCEEDED,
            partnerStatus: PartnerExternalResultStatus.SUCCEEDED,
          },
        ],
      });

      const result = await service.commitRedeem(exchangeId);

      expect(result.status).toBe(
        PartnerExchangeStatus.RECONCILIATION_REQUIRED,
      );
      expect(partnerCoinService.consumeReserve).not.toHaveBeenCalled();
    });

    it('rejects REDEEM without fee snapshot before asset moves', async () => {
      const { service, partnerCoinService, coinService } = buildCommitHarness({
        intent: {
          id: 'intent-1',
          feePolicyId: null,
          feeAmount: null,
          status: PartnerPaymentIntentStatus.PAYMENT_PROCESSING,
        },
      });

      await expect(service.commitRedeem(exchangeId)).rejects.toMatchObject({
        response: { code: 'PARTNER_FEE_SNAPSHOT_MISSING' },
      });
      expect(partnerCoinService.consumeReserve).not.toHaveBeenCalled();
      expect(coinService.creditSellable).not.toHaveBeenCalled();
    });

    it('does not mark FAILED or release when consumeReserve throws (TQ-2)', async () => {
      const { service, exchange, partnerCoinService, coinService } =
        buildCommitHarness({});
      partnerCoinService.consumeReserve.mockRejectedValue(
        new Error('consume boom'),
      );

      await expect(service.commitRedeem(exchangeId)).rejects.toThrow(
        'consume boom',
      );
      expect(exchange.status).toBe(PartnerExchangeStatus.PARTNER_PROCESSING);
      expect(coinService.creditSellable).not.toHaveBeenCalled();
      expect(partnerCoinService.releaseReserve).not.toHaveBeenCalled();
    });

    it('does not mark FAILED or release when creditSellable throws (TQ-2)', async () => {
      const { service, exchange, partnerCoinService, coinService } =
        buildCommitHarness({});
      coinService.creditSellable.mockRejectedValue(new Error('credit boom'));

      await expect(service.commitRedeem(exchangeId)).rejects.toThrow(
        'credit boom',
      );
      expect(exchange.status).toBe(PartnerExchangeStatus.PARTNER_PROCESSING);
      expect(partnerCoinService.consumeReserve).toHaveBeenCalled();
      expect(partnerCoinService.releaseReserve).not.toHaveBeenCalled();
    });

    it('records fee accrual with REDEEM exchangeType from snapshot', async () => {
      const { service, repos } = buildCommitHarness({});

      await service.commitRedeem(exchangeId);

      expect(repos['PartnerFeeAccrualEntity'].save).toHaveBeenCalledWith(
        expect.objectContaining({
          exchangeType: PartnerExchangeType.REDEEM,
          totalFeeAmount: '350',
          status: PartnerFeeAccrualStatus.ACCRUED,
          feePolicyId: 'fee-1',
        }),
      );
    });
  });

  describe('abortRedeem', () => {
    function buildAbortHarness(options: {
      exchange?: Record<string, unknown>;
      reserve?: { lockedDelta: string } | null;
      closed?: unknown | null;
    }) {
      const exchange = baseRedeemExchange({
        externalResultStatus: PartnerExternalResultStatus.FAILED,
        partnerTransactionId: null,
        ...options.exchange,
      });

      const exchangeRepo = {
        findOne: jest.fn().mockResolvedValue(exchange),
        save: jest.fn(async (row: unknown) => row),
        create: jest.fn((row: unknown) => row),
      };

      const ledgerFindOne = jest
        .fn()
        .mockResolvedValueOnce(
          options.reserve === undefined
            ? { lockedDelta: '50000' }
            : options.reserve,
        )
        .mockResolvedValueOnce(
          options.closed === undefined ? null : options.closed,
        );

      const intentRepo = {
        findOne: jest.fn().mockResolvedValue({
          id: 'intent-1',
          status: PartnerPaymentIntentStatus.PAYMENT_PROCESSING,
        }),
        save: jest.fn(async (row: unknown) => row),
        create: jest.fn((row: unknown) => row),
      };

      const eventRepo = {
        findOne: jest.fn().mockResolvedValue(null),
        save: jest.fn(async (row: unknown) => ({ id: 'evt-1', ...row as object })),
        create: jest.fn((row: unknown) => row),
      };

      const manager = {
        getRepository: jest.fn((Entity: { name: string }) => {
          switch (Entity.name) {
            case 'PartnerExchangeEntity':
              return exchangeRepo;
            case 'PartnerCoinLedgerEntryEntity':
              return {
                findOne: ledgerFindOne,
                save: jest.fn(),
                create: jest.fn((row: unknown) => row),
              };
            case 'PartnerPaymentIntentEntity':
              return intentRepo;
            case 'PartnerExchangeEventEntity':
              return eventRepo;
            default:
              throw new Error(`unexpected repo ${Entity.name}`);
          }
        }),
      };

      const partnerCoinService = {
        releaseReserve: jest.fn().mockResolvedValue(undefined),
        consumeReserve: jest.fn(),
      };
      const webhookDeliveriesService = {
        enqueueForEventInTransaction: jest.fn().mockResolvedValue(undefined),
      };

      const service = new PartnerChargeSettlementService(
        { findOne: jest.fn() } as never,
        {} as never,
        partnerCoinService as never,
        {} as never,
        webhookDeliveriesService as never,
        {
          transaction: jest.fn(async (fn: (m: typeof manager) => unknown) =>
            fn(manager),
          ),
        } as never,
      );

      return { service, exchange, partnerCoinService, webhookDeliveriesService };
    }

    it('releases reserve and fails intent', async () => {
      const { service, partnerCoinService, exchange } = buildAbortHarness({});

      const result = await service.abortRedeem(exchangeId);

      expect(result).toMatchObject({
        status: PartnerExchangeStatus.FAILED_CONFIRMED,
        intentStatus: PartnerPaymentIntentStatus.FAILED,
        alreadySettled: false,
      });
      expect(partnerCoinService.releaseReserve).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          amount: '50000',
          entryType: PartnerCoinLedgerEntryType.REDEEM_RESERVE_RELEASE,
          referenceId: exchangeId,
        }),
      );
      expect(exchange.failureCode).toBe('PARTNER_DEBIT_FAILED');
    });

    it('does not release when reserve ownership is missing', async () => {
      const { service, partnerCoinService, exchange } = buildAbortHarness({
        reserve: null,
      });

      const result = await service.abortRedeem(exchangeId);

      expect(result.status).toBe(
        PartnerExchangeStatus.RECONCILIATION_REQUIRED,
      );
      expect(partnerCoinService.releaseReserve).not.toHaveBeenCalled();
      expect(exchange.status).toBe(
        PartnerExchangeStatus.RECONCILIATION_REQUIRED,
      );
    });
  });
});
