import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Interval } from '@nestjs/schedule';
import { hostname } from 'os';
import { randomUUID } from 'crypto';
import { DataSource } from 'typeorm';

import {
  PARTNER_EXCHANGE_JOB_BATCH_SIZE,
  PARTNER_EXCHANGE_JOB_INTERVAL_MS,
  PARTNER_EXCHANGE_JOB_LEASE_MS,
  PARTNER_EXCHANGE_JOB_RECON_AFTER_ATTEMPTS,
} from './domain/constants/partner-exchange-job.constants';
import { PartnerExchangeAttemptType } from './domain/enums/partner-exchange-attempt-type.enum';
import { PartnerExchangeJobStatus } from './domain/enums/partner-exchange-job-status.enum';
import { PartnerExchangeJobType } from './domain/enums/partner-exchange-job-type.enum';
import { PartnerExchangeStatus } from './domain/enums/partner-exchange-status.enum';
import { PartnerExternalResultStatus } from './domain/enums/partner-external-result-status.enum';
import { PartnerExchangeAttemptEntity } from './infrastructure/entities/partner-exchange-attempt.entity';
import { PartnerExchangeEntity } from './infrastructure/entities/partner-exchange.entity';
import { PartnerExchangeJobEntity } from './infrastructure/entities/partner-exchange-job.entity';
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
              lastErrorCode: 'WORKER_EXCEPTION',
            },
          );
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
      await this.finishAfterOutcome(item, {
        status: fresh.status,
        externalResultStatus: fresh.externalResultStatus,
        settledStatus: settled?.status ?? null,
      });
      return;
    }

    const mutationAttemptType =
      item.job.jobType === PartnerExchangeJobType.DEBIT
        ? PartnerExchangeAttemptType.DEBIT
        : PartnerExchangeAttemptType.CREDIT;

    const mutationAttempts = await this.dataSource
      .getRepository(PartnerExchangeAttemptEntity)
      .find({
        where: {
          partnerExchangeId: exchange.id,
          attemptType: mutationAttemptType,
        },
        order: { attemptNo: 'ASC' },
      });

    const action = this.decideAction(
      exchange,
      mutationAttempts,
      item.job,
    );
    let outcome: PartnerExchangeJobOutcome = {
      status: exchange.status,
      externalResultStatus: exchange.externalResultStatus,
      settledStatus: null,
    };

    if (action === 'CREDIT') {
      const result = await this.operationsService.startPartnerCredit(
        exchange.id,
      );
      outcome = {
        status: result.status,
        externalResultStatus: result.externalResultStatus,
        settledStatus: result.settledStatus ?? null,
        skipped: result.skipped,
        skipReason: result.skipReason,
      };
    } else if (action === 'DEBIT') {
      const result = await this.operationsService.startPartnerDebit(
        exchange.id,
      );
      outcome = {
        status: result.status,
        externalResultStatus: result.externalResultStatus,
        settledStatus: result.settledStatus ?? null,
        skipped: result.skipped,
        skipReason: result.skipReason,
      };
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
        if (item.job.jobType === PartnerExchangeJobType.DEBIT) {
          const debit = await this.operationsService.startPartnerDebit(
            exchange.id,
          );
          outcome = {
            status: debit.status,
            externalResultStatus: debit.externalResultStatus,
            settledStatus: debit.settledStatus ?? null,
            skipped: debit.skipped,
            skipReason: debit.skipReason,
          };
        } else if (item.job.jobType === PartnerExchangeJobType.CREDIT) {
          const credit = await this.operationsService.startPartnerCredit(
            exchange.id,
          );
          outcome = {
            status: credit.status,
            externalResultStatus: credit.externalResultStatus,
            settledStatus: credit.settledStatus ?? null,
            skipped: credit.skipped,
            skipReason: credit.skipReason,
          };
        }
      }
    }

    await this.finishAfterOutcome(item, outcome);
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
    mutationAttempts: PartnerExchangeAttemptEntity[],
    job: PartnerExchangeJobEntity,
  ): 'CREDIT' | 'DEBIT' | 'STATUS' {
    if (
      exchange.status === PartnerExchangeStatus.RECONCILIATION_REQUIRED ||
      job.status === PartnerExchangeJobStatus.MANUAL_REVIEW ||
      job.jobType === PartnerExchangeJobType.STATUS_SYNC ||
      job.jobType === PartnerExchangeJobType.SETTLE
    ) {
      return 'STATUS';
    }

    if (mutationAttempts.length === 0) {
      if (
        exchange.status === PartnerExchangeStatus.ASSET_LOCKED &&
        exchange.externalResultStatus ===
          PartnerExternalResultStatus.NOT_REQUESTED
      ) {
        if (job.jobType === PartnerExchangeJobType.DEBIT) {
          return 'DEBIT';
        }
        if (job.jobType === PartnerExchangeJobType.CREDIT) {
          return 'CREDIT';
        }
      }
      return 'STATUS';
    }

    // Attempt REQUESTED만으로 호출 여부를 단정하지 않음 → STATUS 우선
    return 'STATUS';
  }

  private async finishAfterOutcome(
    item: ClaimedJob,
    outcome: PartnerExchangeJobOutcome,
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
      const mutationType =
        item.job.jobType === PartnerExchangeJobType.DEBIT
          ? PartnerExchangeJobType.DEBIT
          : PartnerExchangeJobType.CREDIT;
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
      const updateResult = await this.dataSource
        .getRepository(PartnerExchangeEntity)
        .createQueryBuilder()
        .update(PartnerExchangeEntity)
        .set({ status: PartnerExchangeStatus.RECONCILIATION_REQUIRED })
        .where('id = :id', { id: item.job.partnerExchangeId })
        .andWhere('status IN (:...statuses)', {
          statuses: [
            PartnerExchangeStatus.ASSET_LOCKED,
            PartnerExchangeStatus.PARTNER_PROCESSING,
          ],
        })
        .execute();

      if ((updateResult.affected ?? 0) > 0) {
        await this.notifyReconRequired(item.job.partnerExchangeId);
      }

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
