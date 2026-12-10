/**
 * TQ-3: Operations 본체 — Attempt 선기록 · Gate3 skip · 출시 플래그 무관 실행 · STATUS.
 */
import { ConfigService } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

import { encryptAccountNumber } from '../../common/utils/account-crypto.util';
import { PartnerClientEnvironment } from './domain/enums/partner-client-environment.enum';
import { PartnerClientProcessingModel } from './domain/enums/partner-client-processing-model.enum';
import { PartnerClientSecretStatus } from './domain/enums/partner-client-secret-status.enum';
import { PartnerClientSecretType } from './domain/enums/partner-client-secret-type.enum';
import { PartnerExchangeAttemptResult } from './domain/enums/partner-exchange-attempt-result.enum';
import { PartnerExchangeAttemptType } from './domain/enums/partner-exchange-attempt-type.enum';
import { PartnerExchangeStatus } from './domain/enums/partner-exchange-status.enum';
import { PartnerExchangeType } from './domain/enums/partner-exchange-type.enum';
import { PartnerExternalResultStatus } from './domain/enums/partner-external-result-status.enum';
import { PartnerPaymentIntentStatus } from './domain/enums/partner-payment-intent-status.enum';
import { PartnerAssetEntity } from './infrastructure/entities/partner-asset.entity';
import { PartnerClientSecretEntity } from './infrastructure/entities/partner-client-secret.entity';
import { PartnerClientEntity } from './infrastructure/entities/partner-client.entity';
import { PartnerExchangeAttemptEntity } from './infrastructure/entities/partner-exchange-attempt.entity';
import { PartnerExchangeEntity } from './infrastructure/entities/partner-exchange.entity';
import { PartnerPaymentIntentEntity } from './infrastructure/entities/partner-payment-intent.entity';
import { UserPartnerLinkEntity } from './infrastructure/entities/user-partner-link.entity';
import { PartnerChargeSettlementService } from './partner-charge-settlement.service';
import { PartnerOperationsClient } from './partner-operations.client';
import { PartnerOperationsService } from './partner-operations.service';
import { OUTBOUND_MUTATION_PAUSED_REASON } from './utils/partner-production-exchange-gate.util';

const ENCRYPTION_KEY = 'tq3-test-encryption-key-32bytes!!';
const SIGNING_SECRET = 'ops-signing-secret';

type Row = { id: string } & Record<string, unknown>;

describe('PartnerOperationsService (TQ-3)', () => {
  const exchangeId = 'ex-1';
  const partnerId = 'partner-1';
  const clientId = 'client-1';
  const intentId = 'intent-1';
  const linkId = 'link-1';
  const assetId = 'asset-1';
  const secretId = 'secret-1';

  let service: PartnerOperationsService;
  let configEnv: Record<string, string | undefined>;
  let callMock: jest.Mock;
  let settleMock: jest.Mock;
  let exchanges: Map<string, Row>;
  let attempts: Map<string, Row>;
  let clients: Map<string, Row>;
  let secrets: Map<string, Row>;
  let intents: Map<string, Row>;
  let links: Map<string, Row>;
  let assets: Map<string, Row>;
  let callOrder: string[];

  function seedEligibleExchange(
    operation: 'CREDIT' | 'DEBIT',
    overrides: {
      environment?: PartnerClientEnvironment;
      operationsBaseUrl?: string | null;
      secret?: boolean;
      intent?: boolean;
      exchangeStatus?: PartnerExchangeStatus;
      externalResultStatus?: PartnerExternalResultStatus;
    } = {},
  ): void {
    const environment =
      overrides.environment ?? PartnerClientEnvironment.SANDBOX;
    const operationsBaseUrl =
      overrides.operationsBaseUrl === undefined
        ? environment === PartnerClientEnvironment.PRODUCTION
          ? 'https://partner.example.com'
          : 'http://localhost:3999'
        : overrides.operationsBaseUrl;

    exchanges.set(exchangeId, {
      id: exchangeId,
      exchangeNumber: operation === 'CREDIT' ? 'CH-1' : 'RD-1',
      partnerId,
      partnerClientId: clientId,
      partnerAssetId: assetId,
      userPartnerLinkId: linkId,
      exchangeType:
        operation === 'CREDIT'
          ? PartnerExchangeType.CHARGE
          : PartnerExchangeType.REDEEM,
      amount: '10000',
      status: overrides.exchangeStatus ?? PartnerExchangeStatus.ASSET_LOCKED,
      externalResultStatus:
        overrides.externalResultStatus ??
        PartnerExternalResultStatus.NOT_REQUESTED,
      partnerTransactionId: null,
      partnerProcessingAt: null,
      externalResultAt: null,
    });

    clients.set(clientId, {
      id: clientId,
      partnerId,
      environment,
      processingModel: PartnerClientProcessingModel.BRIT_OPERATIONS,
      operationsBaseUrl,
    });

    if (overrides.intent !== false) {
      intents.set(intentId, {
        id: intentId,
        partnerId,
        partnerClientId: clientId,
        partnerExchangeId: exchangeId,
        externalOrderId: 'ord-1',
        authorizedUserId: 'user-1',
        authorizedAt: new Date(),
        status: PartnerPaymentIntentStatus.PAYMENT_PROCESSING,
      });
    }

    links.set(linkId, {
      id: linkId,
      partnerUserKey: 'PUK-1',
    });
    assets.set(assetId, {
      id: assetId,
      assetCode: 'POINT',
    });

    if (overrides.secret !== false) {
      secrets.set(secretId, {
        id: secretId,
        partnerClientId: clientId,
        secretType: PartnerClientSecretType.OPERATIONS_SIGNING_SECRET,
        status: PartnerClientSecretStatus.ACTIVE,
        secretEncrypted: encryptAccountNumber(SIGNING_SECRET, ENCRYPTION_KEY),
        createdAt: new Date(),
      });
    }
  }

  function entityRepo(store: Map<string, Row>) {
    const query = ({
      where,
      order,
    }: {
      where: Record<string, unknown>;
      order?: Record<string, 'ASC' | 'DESC'>;
    }) => {
      let rows = [...store.values()].filter((row) =>
        Object.entries(where).every(([k, v]) => row[k] === v),
      );
      if (order?.createdAt === 'DESC') {
        rows = rows.sort(
          (a, b) =>
            new Date(String(b.createdAt ?? 0)).getTime() -
            new Date(String(a.createdAt ?? 0)).getTime(),
        );
      }
      return rows;
    };
    return {
      find: jest.fn((options: Parameters<typeof query>[0]) =>
        Promise.resolve(query(options)),
      ),
      findOne: jest.fn((options: Parameters<typeof query>[0]) =>
        Promise.resolve(query(options)[0] ?? null),
      ),
      findOneOrFail: jest.fn(async ({ where }: { where: { id: string } }) => {
        const row = store.get(where.id);
        if (!row) throw new Error('not found');
        return row;
      }),
      save: jest.fn(async (row: Row) => {
        if (!row.id) row.id = `id-${Math.random().toString(36).slice(2, 8)}`;
        store.set(row.id, { ...row });
        return store.get(row.id)!;
      }),
      create: jest.fn((data: Partial<Row>) => ({ ...data }) as Row),
      createQueryBuilder: jest.fn(() => {
        const qb = {
          select: () => qb,
          where: () => qb,
          getRawOne: async () => ({ max: String(store.size) }),
        };
        return qb;
      }),
    };
  }

  async function buildService(): Promise<PartnerOperationsService> {
    const exchangeRepo = entityRepo(exchanges);
    const attemptRepo = entityRepo(attempts);
    attemptRepo.save = jest.fn(async (row: Row) => {
      if (!row.id) row.id = `att-${Math.random().toString(36).slice(2, 8)}`;
      callOrder.push(`attempt-save:${row.result ?? 'n/a'}`);
      attempts.set(row.id, { ...row });
      return attempts.get(row.id)!;
    });

    const clientRepo = entityRepo(clients);
    const secretRepo = entityRepo(secrets);
    const intentRepo = entityRepo(intents);
    const linkRepo = entityRepo(links);
    const assetRepo = entityRepo(assets);

    const reposByEntity = new Map<unknown, ReturnType<typeof entityRepo>>([
      [PartnerExchangeEntity, exchangeRepo],
      [PartnerExchangeAttemptEntity, attemptRepo],
      [PartnerClientEntity, clientRepo],
      [PartnerClientSecretEntity, secretRepo],
      [PartnerPaymentIntentEntity, intentRepo],
      [UserPartnerLinkEntity, linkRepo],
      [PartnerAssetEntity, assetRepo],
    ]);

    const dataSource = {
      transaction: async (fn: (manager: unknown) => Promise<unknown>) =>
        fn({
          getRepository: (Entity: unknown) => {
            const repo = reposByEntity.get(Entity);
            if (!repo) {
              throw new Error(
                `unexpected entity ${(Entity as { name?: string }).name}`,
              );
            }
            return repo;
          },
        }),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PartnerOperationsService,
        {
          provide: getRepositoryToken(PartnerExchangeEntity),
          useValue: exchangeRepo,
        },
        {
          provide: getRepositoryToken(PartnerExchangeAttemptEntity),
          useValue: attemptRepo,
        },
        {
          provide: getRepositoryToken(PartnerClientEntity),
          useValue: clientRepo,
        },
        {
          provide: getRepositoryToken(PartnerClientSecretEntity),
          useValue: secretRepo,
        },
        {
          provide: getRepositoryToken(PartnerAssetEntity),
          useValue: assetRepo,
        },
        {
          provide: getRepositoryToken(UserPartnerLinkEntity),
          useValue: linkRepo,
        },
        {
          provide: getRepositoryToken(PartnerPaymentIntentEntity),
          useValue: intentRepo,
        },
        {
          provide: PartnerOperationsClient,
          useValue: { call: callMock },
        },
        {
          provide: PartnerChargeSettlementService,
          useValue: { settleIfTerminal: settleMock },
        },
        {
          provide: ConfigService,
          useValue: {
            get: (key: string) => configEnv[key],
            getOrThrow: (key: string) => {
              const value = configEnv[key];
              if (value == null) throw new Error(`missing ${key}`);
              return value;
            },
          },
        },
        {
          provide: DataSource,
          useValue: dataSource,
        },
      ],
    }).compile();

    return module.get(PartnerOperationsService);
  }

  beforeEach(() => {
    configEnv = { ACCOUNT_ENCRYPTION_KEY: ENCRYPTION_KEY };
    callOrder = [];
    exchanges = new Map();
    attempts = new Map();
    clients = new Map();
    secrets = new Map();
    intents = new Map();
    links = new Map();
    assets = new Map();
    callMock = jest.fn(async () => {
      callOrder.push('http-call');
      return {
        requestId: 'req-http',
        httpStatus: 200,
        ok: true,
        partnerStatus: PartnerExternalResultStatus.PROCESSING,
        partnerTransactionId: null,
        rawSnippet: null,
        errorCode: null,
        errorMessage: null,
      };
    });
    settleMock = jest.fn().mockResolvedValue(null);
  });

  it('eligible CREDIT: Attempt REQUESTED 선기록 후 HTTP call', async () => {
    seedEligibleExchange('CREDIT');
    service = await buildService();

    const result = await service.startPartnerCredit(exchangeId);

    expect(result.skipped).toBe(false);
    expect(callMock).toHaveBeenCalledTimes(1);
    expect(callOrder[0]).toBe(
      `attempt-save:${PartnerExchangeAttemptResult.REQUESTED}`,
    );
    expect(callOrder).toContain('http-call');
    expect(callOrder.indexOf('http-call')).toBeGreaterThan(0);
    expect(exchanges.get(exchangeId)!.status).toBe(
      PartnerExchangeStatus.PARTNER_PROCESSING,
    );
  });

  it('eligible DEBIT: Attempt REQUESTED 선기록 후 HTTP call', async () => {
    seedEligibleExchange('DEBIT');
    service = await buildService();

    const result = await service.startPartnerDebit(exchangeId);

    expect(result.skipped).toBe(false);
    expect(callMock).toHaveBeenCalledTimes(1);
    expect(callOrder[0]).toBe(
      `attempt-save:${PartnerExchangeAttemptResult.REQUESTED}`,
    );
  });

  it('Gate3 실패(INTENT_NOT_LINKED)면 skip · call 0', async () => {
    seedEligibleExchange('CREDIT', { intent: false });
    service = await buildService();

    const result = await service.startPartnerCredit(exchangeId);

    expect(result).toMatchObject({
      skipped: true,
      skipReason: 'INTENT_NOT_LINKED',
    });
    expect(callMock).not.toHaveBeenCalled();
    expect(attempts.size).toBe(0);
  });

  it('긴급중단이면 CREDIT skip · Attempt/HTTP 없음', async () => {
    configEnv.PARTNER_OUTBOUND_MUTATION_PAUSED = 'true';
    seedEligibleExchange('CREDIT');
    service = await buildService();

    const result = await service.startPartnerCredit(exchangeId);

    expect(result).toMatchObject({
      skipped: true,
      skipReason: OUTBOUND_MUTATION_PAUSED_REASON,
    });
    expect(callMock).not.toHaveBeenCalled();
    expect(attempts.size).toBe(0);
    expect(exchanges.get(exchangeId)!.status).toBe(
      PartnerExchangeStatus.ASSET_LOCKED,
    );
  });

  it('출시 플래그 OFF + Production Client여도 Gate3 ok면 호출 (TQ-3)', async () => {
    seedEligibleExchange('CREDIT', {
      environment: PartnerClientEnvironment.PRODUCTION,
    });
    service = await buildService();

    const result = await service.startPartnerCredit(exchangeId);

    expect(result.skipped).toBe(false);
    expect(callMock).toHaveBeenCalledTimes(1);
  });

  it('in-flight면 ALREADY_IN_FLIGHT_OR_DONE skip', async () => {
    seedEligibleExchange('CREDIT', {
      exchangeStatus: PartnerExchangeStatus.PARTNER_PROCESSING,
      externalResultStatus: PartnerExternalResultStatus.PROCESSING,
    });
    service = await buildService();

    const result = await service.startPartnerCredit(exchangeId);

    expect(result).toMatchObject({
      skipped: true,
      skipReason: 'ALREADY_IN_FLIGHT_OR_DONE',
    });
    expect(callMock).not.toHaveBeenCalled();
  });

  it('OPERATIONS_SECRET_MISSING이면 skip', async () => {
    seedEligibleExchange('CREDIT', { secret: false });
    service = await buildService();

    const result = await service.startPartnerCredit(exchangeId);

    expect(result).toMatchObject({
      skipped: true,
      skipReason: 'OPERATIONS_SECRET_MISSING',
    });
    expect(callMock).not.toHaveBeenCalled();
  });

  it('OPERATIONS_URL_MISSING이면 skip', async () => {
    seedEligibleExchange('CREDIT', { operationsBaseUrl: null });
    service = await buildService();

    const result = await service.startPartnerCredit(exchangeId);

    expect(result).toMatchObject({
      skipped: true,
      skipReason: 'OPERATIONS_URL_MISSING',
    });
    expect(callMock).not.toHaveBeenCalled();
  });

  it('syncPartnerResult: STATUS Attempt 선기록 후 GET call', async () => {
    seedEligibleExchange('CREDIT', {
      exchangeStatus: PartnerExchangeStatus.PARTNER_PROCESSING,
      externalResultStatus: PartnerExternalResultStatus.PROCESSING,
    });
    service = await buildService();

    const result = await service.syncPartnerResult(exchangeId);

    expect(result.skipped).toBe(false);
    expect(callMock).toHaveBeenCalledWith(
      expect.objectContaining({
        method: 'GET',
        rawBody: '',
        pathWithQuery: `/brit/operations/${exchangeId}`,
      }),
    );
    expect(callOrder[0]).toBe(
      `attempt-save:${PartnerExchangeAttemptResult.REQUESTED}`,
    );
    const statusAttempt = [...attempts.values()].find(
      (row) => row.attemptType === PartnerExchangeAttemptType.STATUS,
    );
    expect(statusAttempt).toBeDefined();
  });
});
