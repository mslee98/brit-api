import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';

import { PartnerExchangeJobStatus } from './domain/enums/partner-exchange-job-status.enum';
import { PartnerExchangeJobType } from './domain/enums/partner-exchange-job-type.enum';
import { PartnerExchangeStatus } from './domain/enums/partner-exchange-status.enum';
import { PartnerExchangeType } from './domain/enums/partner-exchange-type.enum';
import { PartnerExternalResultStatus } from './domain/enums/partner-external-result-status.enum';
import { PartnerExchangeAttemptEntity } from './infrastructure/entities/partner-exchange-attempt.entity';
import { PartnerExchangeEntity } from './infrastructure/entities/partner-exchange.entity';
import { PartnerExchangeJobEntity } from './infrastructure/entities/partner-exchange-job.entity';
import { PartnerChargeSettlementService } from './partner-charge-settlement.service';
import { PartnerExchangeJobsService } from './partner-exchange-jobs.service';
import {
  JOB_TYPE_MISMATCH_ERROR,
  PartnerExchangeJobsWorker,
} from './partner-exchange-jobs.worker';
import { PartnerOperationsService } from './partner-operations.service';
import { OUTBOUND_MUTATION_PAUSED_REASON } from './utils/partner-production-exchange-gate.util';

describe('PartnerExchangeJobsWorker', () => {
  const exchangeId = 'ex-1';
  const jobId = 'job-1';

  let worker: PartnerExchangeJobsWorker;
  let dataSource: {
    transaction: jest.Mock;
    getRepository: jest.Mock;
  };
  let jobsService: {
    markCompleted: jest.Mock;
    reschedule: jest.Mock;
    nextBackoffMs: jest.Mock;
  };
  let operationsService: {
    startPartnerCredit: jest.Mock;
    startPartnerDebit: jest.Mock;
    syncPartnerResult: jest.Mock;
  };
  let chargeSettlementService: {
    settleIfTerminal: jest.Mock;
  };
  let exchangeRepo: {
    findOne: jest.Mock;
    findOneOrFail: jest.Mock;
    createQueryBuilder: jest.Mock;
  };
  let reconUpdate: { execute: jest.Mock };
  let attemptRepo: { count: jest.Mock };
  let notificationService: { notifyPartnerReconRequired: jest.Mock };

  /** claim 단계에서 돌려줄 job 한 건 */
  function mockClaimedJob(
    jobType: PartnerExchangeJobType,
    attemptCount = 0,
  ): void {
    dataSource.transaction.mockImplementation(
      async (fn: (m: unknown) => Promise<unknown>) =>
        fn({
          query: jest.fn().mockResolvedValue([{ id: jobId }]),
          getRepository: jest.fn().mockReturnValue({
            findOne: jest.fn().mockResolvedValue({
              id: jobId,
              partnerExchangeId: exchangeId,
              jobType,
              status: PartnerExchangeJobStatus.PENDING,
              attemptCount,
              fenceToken: '0',
              lockedBy: null,
              leaseExpiresAt: null,
              nextRunAt: new Date(),
            }),
            save: jest.fn((job: PartnerExchangeJobEntity) =>
              Promise.resolve(job),
            ),
          }),
        }),
    );
  }
  let jobRepo: { update: jest.Mock };
  let configService: { get: jest.Mock };

  beforeEach(() => {
    reconUpdate = { execute: jest.fn().mockResolvedValue({ affected: 1 }) };
    const reconQuery = {
      update: jest.fn().mockReturnThis(),
      set: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      execute: reconUpdate.execute,
    };
    exchangeRepo = {
      findOne: jest.fn(),
      findOneOrFail: jest.fn(),
      createQueryBuilder: jest.fn().mockReturnValue(reconQuery),
    };
    attemptRepo = {
      count: jest.fn().mockResolvedValue(0),
    };
    notificationService = {
      notifyPartnerReconRequired: jest.fn().mockResolvedValue(undefined),
    };
    jobRepo = {
      update: jest.fn().mockResolvedValue({ affected: 0 }),
    };
    configService = {
      get: jest.fn().mockReturnValue(undefined),
    };

    dataSource = {
      transaction: jest.fn(async (fn: (m: unknown) => Promise<unknown>) =>
        fn({
          query: jest.fn().mockResolvedValue([{ id: jobId }]),
          getRepository: jest.fn().mockReturnValue({
            findOne: jest.fn().mockResolvedValue({
              id: jobId,
              partnerExchangeId: exchangeId,
              jobType: PartnerExchangeJobType.CREDIT,
              status: PartnerExchangeJobStatus.PENDING,
              attemptCount: 0,
              fenceToken: '0',
              lockedBy: null,
              leaseExpiresAt: null,
              nextRunAt: new Date(),
            } as PartnerExchangeJobEntity),
            save: jest.fn(async (job: PartnerExchangeJobEntity) => job),
          }),
        }),
      ),
      getRepository: jest.fn((entity: unknown) => {
        if (entity === PartnerExchangeAttemptEntity) {
          return attemptRepo;
        }
        if (entity === PartnerExchangeEntity) {
          return exchangeRepo;
        }
        if (entity === PartnerExchangeJobEntity) {
          return jobRepo;
        }
        return {};
      }),
    };

    jobsService = {
      markCompleted: jest.fn().mockResolvedValue(true),
      reschedule: jest.fn().mockResolvedValue(true),
      nextBackoffMs: jest.fn().mockReturnValue(5_000),
    };
    operationsService = {
      startPartnerCredit: jest.fn().mockResolvedValue({
        exchangeId,
        status: PartnerExchangeStatus.PARTNER_PROCESSING,
        externalResultStatus: PartnerExternalResultStatus.PROCESSING,
        partnerTransactionId: null,
        skipped: false,
        skipReason: null,
        settledStatus: null,
      }),
      startPartnerDebit: jest.fn().mockResolvedValue({
        exchangeId,
        status: PartnerExchangeStatus.PARTNER_PROCESSING,
        externalResultStatus: PartnerExternalResultStatus.PROCESSING,
        partnerTransactionId: null,
        skipped: false,
        skipReason: null,
        settledStatus: null,
      }),
      syncPartnerResult: jest.fn().mockResolvedValue({
        exchangeId,
        status: PartnerExchangeStatus.COMPLETED,
        externalResultStatus: PartnerExternalResultStatus.SUCCEEDED,
        partnerTransactionId: 'ptx-1',
        skipped: false,
        skipReason: null,
        settledStatus: PartnerExchangeStatus.COMPLETED,
      }),
    };
    chargeSettlementService = {
      settleIfTerminal: jest.fn().mockResolvedValue({
        exchangeId,
        status: PartnerExchangeStatus.COMPLETED,
        externalResultStatus: PartnerExternalResultStatus.SUCCEEDED,
        intentStatus: null,
        alreadySettled: false,
      }),
    };

    worker = new PartnerExchangeJobsWorker(
      dataSource as unknown as DataSource,
      jobsService as unknown as PartnerExchangeJobsService,
      operationsService as unknown as PartnerOperationsService,
      chargeSettlementService as unknown as PartnerChargeSettlementService,
      configService as unknown as ConfigService,
      notificationService as never,
      {
        findActiveAdminUserIds: jest.fn().mockResolvedValue(['admin-1']),
      } as never,
    );
  });

  it('ASSET_LOCKED + CREDIT attempt 없음 → startPartnerCredit', async () => {
    exchangeRepo.findOne.mockResolvedValue({
      id: exchangeId,
      exchangeType: PartnerExchangeType.CHARGE,
      status: PartnerExchangeStatus.ASSET_LOCKED,
      externalResultStatus: PartnerExternalResultStatus.NOT_REQUESTED,
    });
    attemptRepo.count.mockResolvedValue(0);

    await worker.processBatch();

    expect(operationsService.startPartnerCredit).toHaveBeenCalledWith(
      exchangeId,
    );
    expect(operationsService.syncPartnerResult).not.toHaveBeenCalled();
    expect(jobsService.reschedule).toHaveBeenCalled();
  });

  it('CREDIT attempt 존재 → STATUS 우선, CREDIT 재호출 없음', async () => {
    exchangeRepo.findOne.mockResolvedValue({
      id: exchangeId,
      exchangeType: PartnerExchangeType.CHARGE,
      status: PartnerExchangeStatus.PARTNER_PROCESSING,
      externalResultStatus: PartnerExternalResultStatus.UNKNOWN,
    });
    attemptRepo.count.mockResolvedValue(1);
    operationsService.syncPartnerResult.mockResolvedValue({
      exchangeId,
      status: PartnerExchangeStatus.PARTNER_PROCESSING,
      externalResultStatus: PartnerExternalResultStatus.PROCESSING,
      partnerTransactionId: null,
      skipped: false,
      skipReason: null,
      settledStatus: null,
    });

    await worker.processBatch();

    expect(operationsService.syncPartnerResult).toHaveBeenCalledWith(
      exchangeId,
    );
    expect(operationsService.startPartnerCredit).not.toHaveBeenCalled();
  });

  it('COMPLETED Exchange → job markCompleted, 외부 호출 없음', async () => {
    exchangeRepo.findOne.mockResolvedValue({
      id: exchangeId,
      exchangeType: PartnerExchangeType.CHARGE,
      status: PartnerExchangeStatus.COMPLETED,
      externalResultStatus: PartnerExternalResultStatus.SUCCEEDED,
    });

    await worker.processBatch();

    expect(jobsService.markCompleted).toHaveBeenCalled();
    expect(operationsService.startPartnerCredit).not.toHaveBeenCalled();
    expect(operationsService.syncPartnerResult).not.toHaveBeenCalled();
  });

  it('SUCCEEDED면 STATUS 없이 settle만 재시도 후 job 완료', async () => {
    exchangeRepo.findOne.mockResolvedValue({
      id: exchangeId,
      exchangeType: PartnerExchangeType.CHARGE,
      status: PartnerExchangeStatus.PARTNER_PROCESSING,
      externalResultStatus: PartnerExternalResultStatus.SUCCEEDED,
    });
    exchangeRepo.findOneOrFail.mockResolvedValue({
      id: exchangeId,
      status: PartnerExchangeStatus.COMPLETED,
      externalResultStatus: PartnerExternalResultStatus.SUCCEEDED,
    });
    attemptRepo.count.mockResolvedValue(1);

    await worker.processBatch();

    expect(chargeSettlementService.settleIfTerminal).toHaveBeenCalledWith(
      exchangeId,
    );
    expect(operationsService.syncPartnerResult).not.toHaveBeenCalled();
    expect(jobsService.markCompleted).toHaveBeenCalled();
  });

  it('DEBIT job + ASSET_LOCKED → startPartnerDebit only (B5-2)', async () => {
    mockClaimedJob(PartnerExchangeJobType.DEBIT);
    exchangeRepo.findOne.mockResolvedValue({
      id: exchangeId,
      exchangeType: PartnerExchangeType.REDEEM,
      status: PartnerExchangeStatus.ASSET_LOCKED,
      externalResultStatus: PartnerExternalResultStatus.NOT_REQUESTED,
    });
    attemptRepo.count.mockResolvedValue(0);

    await worker.processBatch();

    expect(operationsService.startPartnerDebit).toHaveBeenCalledWith(
      exchangeId,
    );
    expect(operationsService.startPartnerCredit).not.toHaveBeenCalled();
    expect(operationsService.syncPartnerResult).not.toHaveBeenCalled();
  });

  it('DEBIT attempt 존재 → STATUS 우선, DEBIT·CREDIT 재호출 없음', async () => {
    mockClaimedJob(PartnerExchangeJobType.DEBIT, 1);
    exchangeRepo.findOne.mockResolvedValue({
      id: exchangeId,
      exchangeType: PartnerExchangeType.REDEEM,
      status: PartnerExchangeStatus.PARTNER_PROCESSING,
      externalResultStatus: PartnerExternalResultStatus.UNKNOWN,
    });
    attemptRepo.count.mockResolvedValue(1);
    operationsService.syncPartnerResult.mockResolvedValue({
      exchangeId,
      status: PartnerExchangeStatus.PARTNER_PROCESSING,
      externalResultStatus: PartnerExternalResultStatus.PROCESSING,
      partnerTransactionId: null,
      skipped: false,
      skipReason: null,
      settledStatus: null,
    });

    await worker.processBatch();

    expect(operationsService.syncPartnerResult).toHaveBeenCalledWith(
      exchangeId,
    );
    expect(operationsService.startPartnerDebit).not.toHaveBeenCalled();
    expect(operationsService.startPartnerCredit).not.toHaveBeenCalled();
  });

  it('OUTBOUND_MUTATION_PAUSED skip → Job PAUSED (STATUS_SYNC 전환 없음)', async () => {
    exchangeRepo.findOne.mockResolvedValue({
      id: exchangeId,
      exchangeType: PartnerExchangeType.CHARGE,
      status: PartnerExchangeStatus.ASSET_LOCKED,
      externalResultStatus: PartnerExternalResultStatus.NOT_REQUESTED,
    });
    attemptRepo.count.mockResolvedValue(0);
    operationsService.startPartnerCredit.mockResolvedValue({
      exchangeId,
      status: PartnerExchangeStatus.ASSET_LOCKED,
      externalResultStatus: PartnerExternalResultStatus.NOT_REQUESTED,
      partnerTransactionId: null,
      skipped: true,
      skipReason: OUTBOUND_MUTATION_PAUSED_REASON,
      settledStatus: null,
    });

    await worker.processBatch();

    expect(jobsService.reschedule).toHaveBeenCalledWith(
      jobId,
      expect.any(String),
      expect.any(String),
      expect.objectContaining({
        jobType: PartnerExchangeJobType.CREDIT,
        status: PartnerExchangeJobStatus.PAUSED,
        lastErrorCode: OUTBOUND_MUTATION_PAUSED_REASON,
      }),
    );
  });

  it('긴급중단 OFF면 PAUSED job을 PENDING으로 복귀한다', async () => {
    exchangeRepo.findOne.mockResolvedValue({
      id: exchangeId,
      exchangeType: PartnerExchangeType.CHARGE,
      status: PartnerExchangeStatus.ASSET_LOCKED,
      externalResultStatus: PartnerExternalResultStatus.NOT_REQUESTED,
    });
    attemptRepo.count.mockResolvedValue(0);
    configService.get.mockReturnValue(undefined);

    await worker.processBatch();

    expect(jobRepo.update).toHaveBeenCalledWith(
      {
        status: PartnerExchangeJobStatus.PAUSED,
        lastErrorCode: OUTBOUND_MUTATION_PAUSED_REASON,
      },
      expect.objectContaining({
        status: PartnerExchangeJobStatus.PENDING,
        lastErrorCode: null,
      }),
    );
  });

  it('STATUS_SYNC job이라도 한 번도 보내지 않은 CHARGE면 STATUS보다 CREDIT을 먼저 보낸다', async () => {
    mockClaimedJob(PartnerExchangeJobType.STATUS_SYNC, 1);
    exchangeRepo.findOne.mockResolvedValue({
      id: exchangeId,
      exchangeType: PartnerExchangeType.CHARGE,
      status: PartnerExchangeStatus.ASSET_LOCKED,
      externalResultStatus: PartnerExternalResultStatus.NOT_REQUESTED,
    });
    attemptRepo.count.mockResolvedValue(0);

    await worker.processBatch();

    expect(operationsService.startPartnerCredit).toHaveBeenCalledWith(
      exchangeId,
    );
    expect(operationsService.startPartnerDebit).not.toHaveBeenCalled();
    expect(operationsService.syncPartnerResult).not.toHaveBeenCalled();
  });

  it('STATUS_SYNC job이라도 한 번도 보내지 않은 REDEEM이면 DEBIT을 보낸다 (CREDIT 금지)', async () => {
    mockClaimedJob(PartnerExchangeJobType.STATUS_SYNC, 1);
    exchangeRepo.findOne.mockResolvedValue({
      id: exchangeId,
      exchangeType: PartnerExchangeType.REDEEM,
      status: PartnerExchangeStatus.ASSET_LOCKED,
      externalResultStatus: PartnerExternalResultStatus.NOT_REQUESTED,
    });
    attemptRepo.count.mockResolvedValue(0);

    await worker.processBatch();

    expect(operationsService.startPartnerDebit).toHaveBeenCalledWith(
      exchangeId,
    );
    expect(operationsService.startPartnerCredit).not.toHaveBeenCalled();
    expect(operationsService.syncPartnerResult).not.toHaveBeenCalled();
  });

  it('CREDIT job이 REDEEM 거래를 가리키면 어느 쪽도 호출하지 않고 job FAILED · 거래 확인 대기', async () => {
    mockClaimedJob(PartnerExchangeJobType.CREDIT);
    exchangeRepo.findOne.mockResolvedValue({
      id: exchangeId,
      exchangeType: PartnerExchangeType.REDEEM,
      status: PartnerExchangeStatus.ASSET_LOCKED,
      externalResultStatus: PartnerExternalResultStatus.NOT_REQUESTED,
    });

    await worker.processBatch();

    expect(operationsService.startPartnerCredit).not.toHaveBeenCalled();
    expect(operationsService.startPartnerDebit).not.toHaveBeenCalled();
    expect(operationsService.syncPartnerResult).not.toHaveBeenCalled();
    expect(reconUpdate.execute).toHaveBeenCalled();
    expect(notificationService.notifyPartnerReconRequired).toHaveBeenCalled();
    expect(jobsService.reschedule).toHaveBeenCalledWith(
      jobId,
      expect.any(String),
      expect.any(String),
      expect.objectContaining({
        status: PartnerExchangeJobStatus.FAILED,
        lastErrorCode: JOB_TYPE_MISMATCH_ERROR,
      }),
    );
  });

  it('긴급중단 skip은 job 종류가 아니라 거래 종류로 PAUSED 라벨을 단다 (REDEEM → DEBIT)', async () => {
    mockClaimedJob(PartnerExchangeJobType.STATUS_SYNC, 1);
    exchangeRepo.findOne.mockResolvedValue({
      id: exchangeId,
      exchangeType: PartnerExchangeType.REDEEM,
      status: PartnerExchangeStatus.ASSET_LOCKED,
      externalResultStatus: PartnerExternalResultStatus.NOT_REQUESTED,
    });
    operationsService.startPartnerDebit.mockResolvedValue({
      exchangeId,
      status: PartnerExchangeStatus.ASSET_LOCKED,
      externalResultStatus: PartnerExternalResultStatus.NOT_REQUESTED,
      partnerTransactionId: null,
      skipped: true,
      skipReason: OUTBOUND_MUTATION_PAUSED_REASON,
      settledStatus: null,
    });

    await worker.processBatch();

    expect(jobsService.reschedule).toHaveBeenCalledWith(
      jobId,
      expect.any(String),
      expect.any(String),
      expect.objectContaining({
        jobType: PartnerExchangeJobType.DEBIT,
        status: PartnerExchangeJobStatus.PAUSED,
      }),
    );
  });
});
