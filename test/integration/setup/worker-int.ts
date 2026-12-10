import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'crypto';
import { DataSource } from 'typeorm';

import { encryptAccountNumber } from '../../../src/common/utils/account-crypto.util';
import { PartnerClientSecretStatus } from '../../../src/modules/partners/domain/enums/partner-client-secret-status.enum';
import { PartnerClientSecretType } from '../../../src/modules/partners/domain/enums/partner-client-secret-type.enum';
import { PartnerExchangeJobStatus } from '../../../src/modules/partners/domain/enums/partner-exchange-job-status.enum';
import { PartnerExchangeJobType } from '../../../src/modules/partners/domain/enums/partner-exchange-job-type.enum';
import { PartnerExchangeStatus } from '../../../src/modules/partners/domain/enums/partner-exchange-status.enum';
import { PartnerExchangeType } from '../../../src/modules/partners/domain/enums/partner-exchange-type.enum';
import { PartnerExternalResultStatus } from '../../../src/modules/partners/domain/enums/partner-external-result-status.enum';
import { PartnerPaymentIntentStatus } from '../../../src/modules/partners/domain/enums/partner-payment-intent-status.enum';
import { PartnerAssetEntity } from '../../../src/modules/partners/infrastructure/entities/partner-asset.entity';
import { PartnerClientSecretEntity } from '../../../src/modules/partners/infrastructure/entities/partner-client-secret.entity';
import { PartnerClientEntity } from '../../../src/modules/partners/infrastructure/entities/partner-client.entity';
import { PartnerExchangeAttemptEntity } from '../../../src/modules/partners/infrastructure/entities/partner-exchange-attempt.entity';
import { PartnerExchangeJobEntity } from '../../../src/modules/partners/infrastructure/entities/partner-exchange-job.entity';
import { PartnerExchangeEntity } from '../../../src/modules/partners/infrastructure/entities/partner-exchange.entity';
import { PartnerPaymentIntentEntity } from '../../../src/modules/partners/infrastructure/entities/partner-payment-intent.entity';
import { UserPartnerLinkEntity } from '../../../src/modules/partners/infrastructure/entities/user-partner-link.entity';
import { PartnerChargeSettlementService } from '../../../src/modules/partners/partner-charge-settlement.service';
import { PartnerExchangeJobsService } from '../../../src/modules/partners/partner-exchange-jobs.service';
import { PartnerExchangeJobsWorker } from '../../../src/modules/partners/partner-exchange-jobs.worker';
import {
  PartnerOperationsCallInput,
  PartnerOperationsCallResult,
  PartnerOperationsClient,
} from '../../../src/modules/partners/partner-operations.client';
import { PartnerOperationsService } from '../../../src/modules/partners/partner-operations.service';
import { NotificationService } from '../../../src/modules/notifications/notification.service';
import { UserService } from '../../../src/modules/users/user.service';
import { RedeemFixture } from './fixtures';

/** Int 전용 암호화 키 — Operations 서명 키를 실제와 같은 형식(AES-GCM)으로 저장한다. */
const INT_ENCRYPTION_KEY = 'brit-int-account-encryption-key';
const INT_OPERATIONS_BASE_URL = 'https://ops.int.example';

export type RecordedOperationsCall = {
  method: 'POST' | 'GET';
  pathWithQuery: string;
  /** POST 본문의 operation (CREDIT · DEBIT). GET은 null */
  operation: string | null;
  exchangeId: string | null;
};

/**
 * 업체 Operations HTTP 대역. 호출을 기록하고, 필요하면 다음 POST를 붙잡아 둔다.
 * 붙잡힌 동안 테스트가 Lease를 만료시키거나 다른 워커를 돌릴 수 있다.
 */
export class FakeOperationsClient {
  readonly calls: RecordedOperationsCall[] = [];
  postStatus: PartnerExternalResultStatus =
    PartnerExternalResultStatus.PROCESSING;
  getStatus: PartnerExternalResultStatus =
    PartnerExternalResultStatus.PROCESSING;

  private hold: {
    reached: Promise<void>;
    signalReached: () => void;
    released: Promise<void>;
    release: () => void;
  } | null = null;

  /** 지금 붙잡혀 있는 POST를 풀 함수 */
  private releaseCurrent: (() => void) | null = null;

  /** 다음 POST 한 번을 release() 전까지 멈춘다. 반환값은 POST가 도착하면 풀린다. */
  holdNextPost(): Promise<void> {
    let signalReached!: () => void;
    let release!: () => void;
    const reached = new Promise<void>((resolve) => {
      signalReached = resolve;
    });
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    this.hold = { reached, signalReached, released, release };
    return reached;
  }

  releaseHeldPost(): void {
    this.releaseCurrent?.();
    this.releaseCurrent = null;
  }

  posts(): RecordedOperationsCall[] {
    return this.calls.filter((c) => c.method === 'POST');
  }

  gets(): RecordedOperationsCall[] {
    return this.calls.filter((c) => c.method === 'GET');
  }

  async call(
    input: PartnerOperationsCallInput,
  ): Promise<PartnerOperationsCallResult> {
    const body = input.rawBody
      ? (JSON.parse(input.rawBody) as {
          operation?: string;
          exchangeId?: string;
        })
      : null;
    this.calls.push({
      method: input.method,
      pathWithQuery: input.pathWithQuery,
      operation: body?.operation ?? null,
      exchangeId: body?.exchangeId ?? null,
    });

    if (input.method === 'POST' && this.hold) {
      const hold = this.hold;
      this.hold = null;
      this.releaseCurrent = hold.release;
      hold.signalReached();
      await hold.released;
    }

    return {
      requestId: randomUUID(),
      httpStatus: 200,
      ok: true,
      partnerStatus: input.method === 'POST' ? this.postStatus : this.getStatus,
      partnerTransactionId: null,
      rawSnippet: null,
      errorCode: null,
      errorMessage: null,
    };
  }
}

export type WorkerIntContext = {
  fakeClient: FakeOperationsClient;
  jobsService: PartnerExchangeJobsService;
  operationsService: PartnerOperationsService;
  notifyReconRequired: jest.Mock;
  notifyJobAbnormal: jest.Mock;
  /** 서로 다른 workerId를 가진 워커를 만든다 (다중 인스턴스 흉내) */
  createWorker: () => PartnerExchangeJobsWorker;
};

/**
 * TQ-4: 실 Postgres 위에서 Worker · Jobs · Operations 서비스를 실제 코드로 묶는다.
 * 업체 HTTP만 FakeOperationsClient로 바꾸고, settle은 이 범위 밖이라 no-op이다.
 */
export function createWorkerIntContext(ds: DataSource): WorkerIntContext {
  const fakeClient = new FakeOperationsClient();
  const configService = {
    get: () => undefined,
    getOrThrow: (key: string) => {
      if (key === 'ACCOUNT_ENCRYPTION_KEY') return INT_ENCRYPTION_KEY;
      throw new Error(`unexpected config ${key}`);
    },
  } as unknown as ConfigService;
  const settlementService = {
    settleIfTerminal: () => Promise.resolve(null),
  } as unknown as PartnerChargeSettlementService;
  const notifyReconRequired = jest.fn().mockResolvedValue(undefined);
  const notifyJobAbnormal = jest.fn().mockResolvedValue(undefined);
  const notificationService = {
    notifyPartnerReconRequired: notifyReconRequired,
    notifyPartnerExchangeJobAbnormal: notifyJobAbnormal,
  } as unknown as NotificationService;
  const userService = {
    findActiveAdminUserIds: () => Promise.resolve([]),
  } as unknown as UserService;

  const jobsService = new PartnerExchangeJobsService(
    ds.getRepository(PartnerExchangeJobEntity),
  );
  const operationsService = new PartnerOperationsService(
    ds.getRepository(PartnerExchangeEntity),
    ds.getRepository(PartnerExchangeAttemptEntity),
    ds.getRepository(PartnerClientEntity),
    ds.getRepository(PartnerClientSecretEntity),
    ds.getRepository(PartnerAssetEntity),
    ds.getRepository(UserPartnerLinkEntity),
    ds.getRepository(PartnerPaymentIntentEntity),
    fakeClient as unknown as PartnerOperationsClient,
    settlementService,
    configService,
    ds,
  );

  return {
    fakeClient,
    jobsService,
    operationsService,
    notifyReconRequired,
    notifyJobAbnormal,
    createWorker: () =>
      new PartnerExchangeJobsWorker(
        ds,
        jobsService,
        operationsService,
        settlementService,
        configService,
        notificationService,
        userService,
      ),
  };
}

/** Client를 BRIT_OPERATIONS 실행 가능 상태로 만든다 (URL · 서명 키). */
export async function enableOperations(
  ds: DataSource,
  fixture: RedeemFixture,
): Promise<void> {
  await ds
    .getRepository(PartnerClientEntity)
    .update(fixture.client.id, { operationsBaseUrl: INT_OPERATIONS_BASE_URL });
  const secretRepo = ds.getRepository(PartnerClientSecretEntity);
  await secretRepo.save(
    secretRepo.create({
      partnerClientId: fixture.client.id,
      secretType: PartnerClientSecretType.OPERATIONS_SIGNING_SECRET,
      secretHash: 'int-ops-hash',
      secretEncrypted: encryptAccountNumber(
        'int-ops-secret',
        INT_ENCRYPTION_KEY,
      ),
      status: PartnerClientSecretStatus.ACTIVE,
      expiresAt: null,
    }),
  );
}

export type MutationReadyExchange = {
  exchange: PartnerExchangeEntity;
  job: PartnerExchangeJobEntity;
};

/**
 * 사용자 승인·자산 잠금까지 끝나고 업체 호출만 남은 Exchange + 실행 대기 job.
 * jobType은 일부러 거래 종류와 다르게 줄 수 있다 (혼선 회귀 검증용).
 */
export async function seedMutationReadyExchange(
  ds: DataSource,
  fixture: RedeemFixture,
  input: {
    exchangeType: PartnerExchangeType;
    jobType: PartnerExchangeJobType;
    amount?: string;
  },
): Promise<MutationReadyExchange> {
  const amount = input.amount ?? '10000';
  const now = new Date();
  const prefix =
    input.exchangeType === PartnerExchangeType.REDEEM ? 'RD' : 'CH';

  const exchange = await ds.getRepository(PartnerExchangeEntity).save(
    ds.getRepository(PartnerExchangeEntity).create({
      exchangeNumber: `${prefix}-T4-${randomUUID().slice(0, 8)}`,
      idempotencyKey: `t4-${randomUUID()}`,
      userPartnerLinkId: fixture.link.id,
      userId: fixture.user.id,
      partnerId: fixture.partner.id,
      partnerAssetId: fixture.asset.id,
      partnerClientId: fixture.client.id,
      exchangeType: input.exchangeType,
      amount,
      status: PartnerExchangeStatus.ASSET_LOCKED,
      externalResultStatus: PartnerExternalResultStatus.NOT_REQUESTED,
      partnerTransactionId: null,
      requestedAt: now,
      assetLockedAt: now,
    }),
  );

  await ds.getRepository(PartnerPaymentIntentEntity).save(
    ds.getRepository(PartnerPaymentIntentEntity).create({
      partnerId: fixture.partner.id,
      partnerClientId: fixture.client.id,
      externalOrderId: `ord-t4-${randomUUID().slice(0, 8)}`,
      exchangeType: input.exchangeType,
      partnerUserKey: fixture.partnerUserKey,
      amount,
      feeAmount: '0',
      feePolicyId: null,
      totalDebit: amount,
      amountLockedAt: now,
      assetCode: fixture.asset.assetCode,
      returnOrigin: 'http://localhost:3999',
      status: PartnerPaymentIntentStatus.PAYMENT_PROCESSING,
      expiresAt: new Date(now.getTime() + 10 * 60 * 1000),
      authorizedUserId: fixture.user.id,
      partnerExchangeId: exchange.id,
      authorizedAt: now,
      completedAt: null,
      failedAt: null,
      cancelledAt: null,
      failureCode: null,
      failureMessage: null,
      metadata: null,
    }),
  );

  const jobRepo = ds.getRepository(PartnerExchangeJobEntity);
  const job = await jobRepo.save(
    jobRepo.create({
      partnerExchangeId: exchange.id,
      jobType: input.jobType,
      status: PartnerExchangeJobStatus.PENDING,
      attemptCount: 0,
      nextRunAt: new Date(now.getTime() - 1_000),
      lockedBy: null,
      leaseExpiresAt: null,
      fenceToken: '0',
      lastErrorCode: null,
      completedAt: null,
    }),
  );

  return { exchange, job };
}

/** 지금 claim 중인 job의 Lease를 강제로 만료시킨다 (워커가 멈춘 상황 흉내). */
export async function expireJobLease(
  ds: DataSource,
  jobId: string,
): Promise<void> {
  await ds.query(
    `UPDATE partner_exchange_jobs
        SET lease_expires_at = NOW() - INTERVAL '1 second'
      WHERE id = $1`,
    [jobId],
  );
}

export async function countMutationAttempts(
  ds: DataSource,
  exchangeId: string,
): Promise<{ credit: number; debit: number; status: number }> {
  const rows: Array<{ attempt_type: string; count: string }> = await ds.query(
    `SELECT attempt_type, COUNT(*)::text AS count
       FROM partner_exchange_attempts
      WHERE partner_exchange_id = $1
      GROUP BY attempt_type`,
    [exchangeId],
  );
  const byType = new Map(rows.map((r) => [r.attempt_type, Number(r.count)]));
  return {
    credit: byType.get('CREDIT') ?? 0,
    debit: byType.get('DEBIT') ?? 0,
    status: byType.get('STATUS') ?? 0,
  };
}
