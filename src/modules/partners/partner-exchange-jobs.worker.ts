import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Interval } from '@nestjs/schedule';
import { hostname } from 'os';
import { randomUUID } from 'crypto';
import { DataSource, In } from 'typeorm';

import {
  PARTNER_EXCHANGE_JOB_ABNORMAL_RETRY_ATTEMPTS,
  PARTNER_EXCHANGE_JOB_BATCH_SIZE,
  PARTNER_EXCHANGE_JOB_INTERVAL_MS,
  PARTNER_EXCHANGE_JOB_LEASE_MS,
  PARTNER_EXCHANGE_JOB_RECON_AFTER_ATTEMPTS,
  PARTNER_EXCHANGE_JOB_WORKER_EXCEPTION,
} from './domain/constants/partner-exchange-job.constants';
import { PartnerExchangeAttemptType } from './domain/enums/partner-exchange-attempt-type.enum';
import { PartnerExchangeJobStatus } from './domain/enums/partner-exchange-job-status.enum';
import { PartnerExchangeJobType } from './domain/enums/partner-exchange-job-type.enum';
import { PartnerExchangeStatus } from './domain/enums/partner-exchange-status.enum';
import { PartnerExchangeType } from './domain/enums/partner-exchange-type.enum';
import { PartnerExternalResultStatus } from './domain/enums/partner-external-result-status.enum';
import { PartnerExchangeAttemptEntity } from './infrastructure/entities/partner-exchange-attempt.entity';
import { PartnerExchangeEntity } from './infrastructure/entities/partner-exchange.entity';
import { PartnerExchangeJobEntity } from './infrastructure/entities/partner-exchange-job.entity';
import type { PartnerExchangeJobAbnormalReason } from '../notifications/domain/constants/notification.constants';
import { NotificationService } from '../notifications/notification.service';
import { UserService } from '../users/user.service';
import { PartnerChargeSettlementService } from './partner-charge-settlement.service';
import { PartnerExchangeJobsService } from './partner-exchange-jobs.service';
import { PartnerOperationsService } from './partner-operations.service';
import { isTerminalExternalResult } from './utils/partner-external-result.util';
import {
  isOutboundMutationPaused,
  OUTBOUND_MUTATION_PAUSED_REASON,
} from './utils/partner-production-exchange-gate.util';

type ClaimedJob = {
  job: PartnerExchangeJobEntity;
  lockedBy: string;
  fenceToken: string;
};

/** Worker 처리 결과. exchange.status narrowing에 묶이지 않도록 전체 enum을 유지한다. */
type PartnerExchangeJobOutcome = {
  status: PartnerExchangeStatus;
  externalResultStatus: PartnerExternalResultStatus;
  settledStatus: PartnerExchangeStatus | null;
  skipped?: boolean;
  skipReason?: string | null;
};

type MutationJobType =
  PartnerExchangeJobType.CREDIT | PartnerExchangeJobType.DEBIT;

/** 업체에 보낼 변경 호출은 job 종류가 아니라 거래 종류로 정한다 (CHARGE=CREDIT, REDEEM=DEBIT). */
export function mutationJobTypeFor(
  exchangeType: PartnerExchangeType,
): MutationJobType {
  return exchangeType === PartnerExchangeType.REDEEM
    ? PartnerExchangeJobType.DEBIT
    : PartnerExchangeJobType.CREDIT;
}

/** job이 CREDIT/DEBIT 라벨을 달고 있는데 거래 종류와 어긋나면 데이터 이상이다. */
function hasMutationTypeMismatch(
  job: PartnerExchangeJobEntity,
  exchange: PartnerExchangeEntity,
): boolean {
  const isMutationJob =
    job.jobType === PartnerExchangeJobType.CREDIT ||
    job.jobType === PartnerExchangeJobType.DEBIT;
  return (
    isMutationJob && job.jobType !== mutationJobTypeFor(exchange.exchangeType)
  );
}

export const JOB_TYPE_MISMATCH_ERROR = 'JOB_TYPE_MISMATCH';

/**
 * 직전 시도도 예외였고 이번 시도가 기준 횟수 이상 — 같은 오류가 반복되는 job (AD-8).
 * claim은 attemptCount를 올리고 lastErrorCode는 지우지 않으므로, 이번 시도 번호와 직전 결과를 함께 본다.
 */
export function isRepeatedWorkerException(
  job: Pick<PartnerExchangeJobEntity, 'lastErrorCode' | 'attemptCount'>,
): boolean {
  return (
    job.lastErrorCode === PARTNER_EXCHANGE_JOB_WORKER_EXCEPTION &&
    job.attemptCount >= PARTNER_EXCHANGE_JOB_ABNORMAL_RETRY_ATTEMPTS
  );
}

/**
 * B4-4: 지급 Outbox Worker.
 * - Lease 획득 후 HTTP는 트랜잭션 밖
 * - 불명 시 STATUS 우선 (신규 거래번호 CREDIT 금지)
 * - settle/sync는 B4-2/B4-3 서비스 재사용
 */
@Injectable()
export class PartnerExchangeJobsWorker {
  private readonly logger = new Logger(PartnerExchangeJobsWorker.name);
  private isRunning = false;
  private readonly workerId = `${hostname()}:${process.pid}:${randomUUID().slice(0, 8)}`;

  constructor(
    private readonly dataSource: DataSource,
    private readonly jobsService: PartnerExchangeJobsService,
    private readonly operationsService: PartnerOperationsService,
    private readonly chargeSettlementService: PartnerChargeSettlementService,
    private readonly configService: ConfigService,
    private readonly notificationService: NotificationService,
    private readonly userService: UserService,
  ) {}

  @Interval(PARTNER_EXCHANGE_JOB_INTERVAL_MS)
  async processBatch(): Promise<void> {
    if (this.isRunning) {
      return;
    }
    this.isRunning = true;
    try {
      await this.resumePausedJobsIfUnpaused();
      const claimed = await this.claimPendingBatch();
      for (const item of claimed) {
        try {
          await this.processJob(item);
        } catch (error) {
          this.logger.warn(
            `exchange job failed id=${item.job.id}: ${
              error instanceof Error ? error.message : String(error)
            }`,
          );
          await this.jobsService.reschedule(
            item.job.id,
            item.lockedBy,
            item.fenceToken,
            {
              jobType: PartnerExchangeJobType.STATUS_SYNC,
              status: PartnerExchangeJobStatus.PENDING,
              delayMs: this.jobsService.nextBackoffMs(
                item.job.attemptCount,
                false,
              ),
              lastErrorCode: PARTNER_EXCHANGE_JOB_WORKER_EXCEPTION,
            },
          );
          if (isRepeatedWorkerException(item.job)) {
            await this.notifyJobAbnormal(item.job, 'REPEATED_WORKER_EXCEPTION');
          }
        }
      }
    } catch (error) {
      this.logger.warn(
        `exchange job batch failed: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    } finally {
      this.isRunning = false;
    }
  }

  private async claimPendingBatch(): Promise<ClaimedJob[]> {
    return this.dataSource.transaction(async (manager) => {
      const rows: Array<{ id: string }> = await manager.query(
        `
        SELECT id
        FROM partner_exchange_jobs
        WHERE (
            status = $1
            AND next_run_at <= NOW()
          )
          OR (
            status = $2
            AND lease_expires_at IS NOT NULL
            AND lease_expires_at < NOW()
          )
          OR (
            status = $3
            AND next_run_at <= NOW()
          )
        ORDER BY next_run_at ASC
        FOR UPDATE SKIP LOCKED
        LIMIT $4
        `,
        [
          PartnerExchangeJobStatus.PENDING,
          PartnerExchangeJobStatus.CLAIMED,
          PartnerExchangeJobStatus.MANUAL_REVIEW,
          PARTNER_EXCHANGE_JOB_BATCH_SIZE,
        ],
      );
      if (rows.length === 0) {
        return [];
      }

      const repo = manager.getRepository(PartnerExchangeJobEntity);
      const claimed: ClaimedJob[] = [];
      const now = Date.now();
      for (const row of rows) {
        const job = await repo.findOne({ where: { id: row.id } });
        if (!job) {
          continue;
        }
        const fence = String(BigInt(job.fenceToken || '0') + 1n);
        job.status = PartnerExchangeJobStatus.CLAIMED;
        job.attemptCount += 1;
        job.lockedBy = this.workerId;
        job.leaseExpiresAt = new Date(now + PARTNER_EXCHANGE_JOB_LEASE_MS);
        job.fenceToken = fence;
        job.nextRunAt = new Date(now + PARTNER_EXCHANGE_JOB_LEASE_MS);
        const saved = await repo.save(job);
        claimed.push({
          job: saved,
          lockedBy: this.workerId,
          fenceToken: fence,
        });
      }
      return claimed;
    });
  }

  private async processJob(item: ClaimedJob): Promise<void> {
    const exchange = await this.dataSource
      .getRepository(PartnerExchangeEntity)
      .findOne({ where: { id: item.job.partnerExchangeId } });
    if (!exchange) {
      await this.jobsService.reschedule(
        item.job.id,
        item.lockedBy,
        item.fenceToken,
        {
          jobType: item.job.jobType,
          status: PartnerExchangeJobStatus.FAILED,
          delayMs: 0,
          lastErrorCode: 'EXCHANGE_NOT_FOUND',
        },
      );
      return;
    }

    if (
      exchange.status === PartnerExchangeStatus.COMPLETED ||
      exchange.status === PartnerExchangeStatus.FAILED_CONFIRMED
    ) {
      await this.jobsService.markCompleted(
        item.job.id,
        item.lockedBy,
        item.fenceToken,
      );
      return;
    }

    // 외부 최종 증거가 있으면 STATUS HTTP 없이 내부 settle만 재시도
    if (isTerminalExternalResult(exchange.externalResultStatus)) {
      const settled =
        await this.chargeSettlementService.settleIfTerminal(exchange.id);
      const fresh = await this.dataSource
        .getRepository(PartnerExchangeEntity)
        .findOneOrFail({ where: { id: exchange.id } });
      await this.finishAfterOutcome(
        item,
        {
          status: fresh.status,
          externalResultStatus: fresh.externalResultStatus,
          settledStatus: settled?.status ?? null,
        },
        exchange.exchangeType,
      );
      return;
    }

    // CREDIT·DEBIT 어느 쪽이든 한 번이라도 보낸 기록이 있으면 결과를 모르는 상태다 — STATUS만 한다.
    const mutationAttemptCount = await this.dataSource
      .getRepository(PartnerExchangeAttemptEntity)
      .count({
        where: {
          partnerExchangeId: exchange.id,
          attemptType: In([
            PartnerExchangeAttemptType.CREDIT,
            PartnerExchangeAttemptType.DEBIT,
          ]),
        },
      });

    const action = this.decideAction(exchange, mutationAttemptCount, item.job);
    let outcome: PartnerExchangeJobOutcome = {
      status: exchange.status,
      externalResultStatus: exchange.externalResultStatus,
      settledStatus: null,
    };

    if (action === 'MISMATCH') {
      await this.stopForJobTypeMismatch(item, exchange);
      return;
    }

    if (action === 'MUTATION') {
      outcome = await this.startMutation(exchange);
    } else if (action === 'STATUS') {
      const result = await this.operationsService.syncPartnerResult(
        exchange.id,
      );
      outcome = {
        status: result.status,
        externalResultStatus: result.externalResultStatus,
        settledStatus: result.settledStatus ?? null,
        skipped: result.skipped,
        skipReason: result.skipReason,
      };

      // ASSET_LOCKED + NOT_REQUESTED 만 최초 mutation 재시도
      if (
        outcome.status === PartnerExchangeStatus.ASSET_LOCKED &&
        outcome.externalResultStatus ===
          PartnerExternalResultStatus.NOT_REQUESTED
      ) {
        outcome = await this.startMutation(exchange);
      }
    }

    await this.finishAfterOutcome(item, outcome, exchange.exchangeType);
  }

  /** 거래 종류에 맞는 변경 호출 한 번. 실행권(행 잠금·상태 조건)은 Operations 서비스가 다시 검사한다. */
  private async startMutation(
    exchange: PartnerExchangeEntity,
  ): Promise<PartnerExchangeJobOutcome> {
    const result =
      mutationJobTypeFor(exchange.exchangeType) === PartnerExchangeJobType.DEBIT
        ? await this.operationsService.startPartnerDebit(exchange.id)
        : await this.operationsService.startPartnerCredit(exchange.id);
    return {
      status: result.status,
      externalResultStatus: result.externalResultStatus,
      settledStatus: result.settledStatus ?? null,
      skipped: result.skipped,
      skipReason: result.skipReason,
    };
  }

  /**
   * job 라벨(CREDIT/DEBIT)과 거래 종류가 어긋남 — 어느 쪽도 호출하지 않는다.
   * job은 멈추고(FAILED) 거래는 운영 확인(RECONCILIATION_REQUIRED)으로 넘긴다.
   */
  private async stopForJobTypeMismatch(
    item: ClaimedJob,
    exchange: PartnerExchangeEntity,
  ): Promise<void> {
    this.logger.error(
      `exchange job type mismatch job=${item.job.id} jobType=${item.job.jobType} exchange=${exchange.id} exchangeType=${exchange.exchangeType}`,
    );
    await this.markReconRequired(exchange.id);
    await this.jobsService.reschedule(
      item.job.id,
      item.lockedBy,
      item.fenceToken,
      {
        jobType: item.job.jobType,
        status: PartnerExchangeJobStatus.FAILED,
        delayMs: 0,
        lastErrorCode: JOB_TYPE_MISMATCH_ERROR,
      },
    );
    await this.notifyJobAbnormal(item.job, 'JOB_TYPE_MISMATCH');
  }

  /** 긴급중단 OFF면 PAUSED job을 PENDING으로 복귀 (STATUS_SYNC 루프 없음) */
  private async resumePausedJobsIfUnpaused(): Promise<void> {
    if (isOutboundMutationPaused(this.configService)) {
      return;
    }
    await this.dataSource.getRepository(PartnerExchangeJobEntity).update(
      {
        status: PartnerExchangeJobStatus.PAUSED,
        lastErrorCode: OUTBOUND_MUTATION_PAUSED_REASON,
      },
      {
        status: PartnerExchangeJobStatus.PENDING,
        nextRunAt: new Date(),
        lastErrorCode: null,
        lockedBy: null,
        leaseExpiresAt: null,
      },
    );
  }

  private decideAction(
    exchange: PartnerExchangeEntity,
    mutationAttemptCount: number,
    job: PartnerExchangeJobEntity,
  ): 'MUTATION' | 'STATUS' | 'MISMATCH' {
    if (
      exchange.status === PartnerExchangeStatus.RECONCILIATION_REQUIRED ||
      job.status === PartnerExchangeJobStatus.MANUAL_REVIEW
    ) {
      return 'STATUS';
    }

    if (hasMutationTypeMismatch(job, exchange)) {
      return 'MISMATCH';
    }

    // 한 번도 보내지 않았고 아직 요청 전이면 job 종류(STATUS_SYNC 포함)와 상관없이 변경 호출부터.
    // STATUS를 먼저 부르면 Exchange가 PARTNER_PROCESSING으로 넘어가 변경 호출 기회를 잃는다.
    if (
      mutationAttemptCount === 0 &&
      exchange.status === PartnerExchangeStatus.ASSET_LOCKED &&
      exchange.externalResultStatus ===
        PartnerExternalResultStatus.NOT_REQUESTED
    ) {
      return 'MUTATION';
    }

    // Attempt REQUESTED만으로 호출 여부를 단정하지 않음 → STATUS 우선
    return 'STATUS';
  }

  private async finishAfterOutcome(
    item: ClaimedJob,
    outcome: PartnerExchangeJobOutcome,
    exchangeType: PartnerExchangeType,
  ): Promise<void> {
    const terminalExchange =
      outcome.status === PartnerExchangeStatus.COMPLETED ||
      outcome.status === PartnerExchangeStatus.FAILED_CONFIRMED ||
      outcome.settledStatus === PartnerExchangeStatus.COMPLETED ||
      outcome.settledStatus === PartnerExchangeStatus.FAILED_CONFIRMED;

    if (terminalExchange) {
      await this.jobsService.markCompleted(
        item.job.id,
        item.lockedBy,
        item.fenceToken,
      );
      return;
    }

    // 긴급 중단: 미호출 CREDIT/DEBIT — STATUS_SYNC 루프 없이 PAUSED
    if (
      outcome.skipped &&
      outcome.skipReason === OUTBOUND_MUTATION_PAUSED_REASON
    ) {
      const mutationType = mutationJobTypeFor(exchangeType);
      await this.jobsService.reschedule(
        item.job.id,
        item.lockedBy,
        item.fenceToken,
        {
          jobType: mutationType,
          status: PartnerExchangeJobStatus.PAUSED,
          delayMs: 24 * 60 * 60 * 1000,
          lastErrorCode: OUTBOUND_MUTATION_PAUSED_REASON,
        },
      );
      return;
    }

    // settle이 예약·증거 불변식 위반으로 RECON을 남긴 경우 — 자동 FAILED 금지·운영 조사
    const settleMarkedRecon =
      outcome.status === PartnerExchangeStatus.RECONCILIATION_REQUIRED ||
      outcome.settledStatus === PartnerExchangeStatus.RECONCILIATION_REQUIRED;
    if (settleMarkedRecon) {
      await this.jobsService.reschedule(
        item.job.id,
        item.lockedBy,
        item.fenceToken,
        {
          jobType: PartnerExchangeJobType.STATUS_SYNC,
          status: PartnerExchangeJobStatus.MANUAL_REVIEW,
          delayMs: this.jobsService.nextBackoffMs(item.job.attemptCount, true),
          lastErrorCode: 'RECONCILIATION_REQUIRED',
        },
      );
      return;
    }

    const needsRecon =
      item.job.attemptCount >= PARTNER_EXCHANGE_JOB_RECON_AFTER_ATTEMPTS &&
      !isTerminalExternalResult(outcome.externalResultStatus);

    if (needsRecon) {
      await this.markReconRequired(item.job.partnerExchangeId);

      await this.jobsService.reschedule(
        item.job.id,
        item.lockedBy,
        item.fenceToken,
        {
          jobType: PartnerExchangeJobType.STATUS_SYNC,
          status: PartnerExchangeJobStatus.MANUAL_REVIEW,
          delayMs: this.jobsService.nextBackoffMs(item.job.attemptCount, true),
          lastErrorCode: 'RECONCILIATION_REQUIRED',
        },
      );
      return;
    }

    await this.jobsService.reschedule(
      item.job.id,
      item.lockedBy,
      item.fenceToken,
      {
        jobType: PartnerExchangeJobType.STATUS_SYNC,
        status: PartnerExchangeJobStatus.PENDING,
        delayMs: this.jobsService.nextBackoffMs(item.job.attemptCount, false),
        lastErrorCode: this.errorCodeFor(outcome.externalResultStatus),
      },
    );
  }

  /** 진행 중 거래만 RECONCILIATION_REQUIRED로 올리고, 실제로 바뀌었을 때만 관리자에게 알린다. */
  private async markReconRequired(exchangeId: string): Promise<void> {
    const updateResult = await this.dataSource
      .getRepository(PartnerExchangeEntity)
      .createQueryBuilder()
      .update(PartnerExchangeEntity)
      .set({ status: PartnerExchangeStatus.RECONCILIATION_REQUIRED })
      .where('id = :id', { id: exchangeId })
      .andWhere('status IN (:...statuses)', {
        statuses: [
          PartnerExchangeStatus.ASSET_LOCKED,
          PartnerExchangeStatus.PARTNER_PROCESSING,
        ],
      })
      .execute();

    if ((updateResult.affected ?? 0) > 0) {
      await this.notifyReconRequired(exchangeId);
    }
  }

  private async notifyReconRequired(exchangeId: string): Promise<void> {
    try {
      const exchange = await this.dataSource
        .getRepository(PartnerExchangeEntity)
        .findOne({
          where: { id: exchangeId },
          select: ['id', 'partnerId'],
        });
      if (!exchange) {
        return;
      }
      const adminIds = await this.userService.findActiveAdminUserIds();
      await this.notificationService.notifyPartnerReconRequired({
        partnerId: exchange.partnerId,
        exchangeId: exchange.id,
        recipientUserIds: adminIds,
      });
    } catch (error) {
      this.logger.warn(
        `recon notify failed exchange=${exchangeId}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  /** 지급 작업 이상 → 관리자 알림. 알림 실패가 워커 흐름을 막지 않는다. */
  private async notifyJobAbnormal(
    job: PartnerExchangeJobEntity,
    reason: PartnerExchangeJobAbnormalReason,
  ): Promise<void> {
    try {
      const exchange = await this.dataSource
        .getRepository(PartnerExchangeEntity)
        .findOne({
          where: { id: job.partnerExchangeId },
          select: ['id', 'partnerId'],
        });
      if (!exchange) {
        return;
      }
      const adminIds = await this.userService.findActiveAdminUserIds();
      await this.notificationService.notifyPartnerExchangeJobAbnormal({
        partnerId: exchange.partnerId,
        exchangeId: exchange.id,
        jobId: job.id,
        reason,
        recipientUserIds: adminIds,
      });
    } catch (error) {
      this.logger.warn(
        `job abnormal notify failed job=${job.id} reason=${reason}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  private errorCodeFor(
    external: PartnerExternalResultStatus,
  ): string | null {
    switch (external) {
      case PartnerExternalResultStatus.PROCESSING:
        return 'PARTNER_PROCESSING';
      case PartnerExternalResultStatus.UNKNOWN:
        return 'EXTERNAL_UNKNOWN';
      case PartnerExternalResultStatus.NOT_FOUND:
        return 'EXTERNAL_NOT_FOUND';
      case PartnerExternalResultStatus.NOT_REQUESTED:
        return 'CREDIT_PENDING';
      default:
        return null;
    }
  }
}
