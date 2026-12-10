/**
 * D10 (AD-8): 업체 대시보드 「지급 작업 이상」 — 실제 SQL로 집계 조건을 검증한다.
 */
import { DataSource } from 'typeorm';

import { PartnerJobAbnormalKind } from '../../../src/modules/dashboards/domain/enums/partner-job-abnormal-kind.enum';
import { PartnerDashboardService } from '../../../src/modules/dashboards/partner-dashboard.service';
import { PartnerExchangeJobStatus } from '../../../src/modules/partners/domain/enums/partner-exchange-job-status.enum';
import { PartnerExchangeJobType } from '../../../src/modules/partners/domain/enums/partner-exchange-job-type.enum';
import { PartnerExchangeStatus } from '../../../src/modules/partners/domain/enums/partner-exchange-status.enum';
import { PartnerExchangeType } from '../../../src/modules/partners/domain/enums/partner-exchange-type.enum';
import { PartnerExchangeJobEntity } from '../../../src/modules/partners/infrastructure/entities/partner-exchange-job.entity';
import { seedDashboardExchange } from '../setup/dashboard-fixtures';
import { RedeemFixture, seedRedeemFixture } from '../setup/fixtures';
import {
  destroySharedIntegrationDataSource,
  resetIntegrationDb,
} from '../setup/harness';

const NOW = new Date('2026-12-10T05:00:00.000Z');

async function seedJob(
  ds: DataSource,
  fixture: RedeemFixture,
  input: {
    exchangeStatus: PartnerExchangeStatus;
    jobStatus: PartnerExchangeJobStatus;
    lastErrorCode: string | null;
    attemptCount: number;
    updatedAt: string;
  },
): Promise<{ exchangeId: string; jobId: string }> {
  const exchange = await seedDashboardExchange(ds, fixture, {
    type: PartnerExchangeType.CHARGE,
    amount: '10000',
    status: input.exchangeStatus,
    at: new Date(input.updatedAt),
  });
  const repository = ds.getRepository(PartnerExchangeJobEntity);
  const job = await repository.save(
    repository.create({
      partnerExchangeId: exchange.id,
      jobType: PartnerExchangeJobType.STATUS_SYNC,
      status: input.jobStatus,
      attemptCount: input.attemptCount,
      nextRunAt: new Date(input.updatedAt),
      lockedBy: null,
      leaseExpiresAt: null,
      fenceToken: '0',
      lastErrorCode: input.lastErrorCode,
      completedAt: null,
    }),
  );
  // updated_at은 저장 시 자동으로 지금이 되므로, 머문 시간을 흉내 내려고 직접 맞춘다.
  await ds.query(
    `UPDATE partner_exchange_jobs SET updated_at = $2 WHERE id = $1`,
    [job.id, input.updatedAt],
  );
  return { exchangeId: exchange.id, jobId: job.id };
}

describe('D10 업체 대시보드 jobs (실제 SQL)', () => {
  afterAll(async () => {
    await destroySharedIntegrationDataSource();
  });

  it('끝나지 않은 거래의 멈춤·확인 대기·반복 예외·긴급 중단만 업체별로 센다', async () => {
    const ds = await resetIntegrationDb();
    const shop = await seedRedeemFixture(ds);
    const paused = await seedRedeemFixture(ds);
    await seedRedeemFixture(ds); // 이상 없는 업체 — 목록에 없어야 한다

    const failed = await seedJob(ds, shop, {
      exchangeStatus: PartnerExchangeStatus.RECONCILIATION_REQUIRED,
      jobStatus: PartnerExchangeJobStatus.FAILED,
      lastErrorCode: 'JOB_TYPE_MISMATCH',
      attemptCount: 1,
      updatedAt: '2026-12-10T01:00:00.000Z',
    });
    const review = await seedJob(ds, shop, {
      exchangeStatus: PartnerExchangeStatus.RECONCILIATION_REQUIRED,
      jobStatus: PartnerExchangeJobStatus.MANUAL_REVIEW,
      lastErrorCode: 'RECONCILIATION_REQUIRED',
      attemptCount: 21,
      updatedAt: '2026-12-10T02:00:00.000Z',
    });
    const retrying = await seedJob(ds, shop, {
      exchangeStatus: PartnerExchangeStatus.PARTNER_PROCESSING,
      jobStatus: PartnerExchangeJobStatus.PENDING,
      lastErrorCode: 'WORKER_EXCEPTION',
      attemptCount: 3,
      updatedAt: '2026-12-10T03:00:00.000Z',
    });
    // 예외 2번째까지는 아직 일시 오류로 본다
    await seedJob(ds, shop, {
      exchangeStatus: PartnerExchangeStatus.PARTNER_PROCESSING,
      jobStatus: PartnerExchangeJobStatus.PENDING,
      lastErrorCode: 'WORKER_EXCEPTION',
      attemptCount: 2,
      updatedAt: '2026-12-10T03:30:00.000Z',
    });
    // 업체가 아직 처리 중이라 다시 조회하는 건 정상 재시도
    await seedJob(ds, shop, {
      exchangeStatus: PartnerExchangeStatus.PARTNER_PROCESSING,
      jobStatus: PartnerExchangeJobStatus.PENDING,
      lastErrorCode: 'EXTERNAL_UNKNOWN',
      attemptCount: 9,
      updatedAt: '2026-12-10T03:40:00.000Z',
    });
    // 거래가 이미 끝났으면 남은 FAILED job은 빼고 본다
    await seedJob(ds, shop, {
      exchangeStatus: PartnerExchangeStatus.COMPLETED,
      jobStatus: PartnerExchangeJobStatus.FAILED,
      lastErrorCode: 'JOB_TYPE_MISMATCH',
      attemptCount: 1,
      updatedAt: '2026-12-09T03:00:00.000Z',
    });
    const held = await seedJob(ds, paused, {
      exchangeStatus: PartnerExchangeStatus.ASSET_LOCKED,
      jobStatus: PartnerExchangeJobStatus.PAUSED,
      lastErrorCode: 'OUTBOUND_MUTATION_PAUSED',
      attemptCount: 1,
      updatedAt: '2026-12-09T23:00:00.000Z',
    });

    const result = await new PartnerDashboardService(ds).getJobs(NOW);

    expect(result.asOf).toBe(NOW.toISOString());
    expect(result.total).toEqual({
      failed: 1,
      manualReview: 1,
      retrying: 1,
      paused: 1,
    });
    // 손대야 하는 작업이 있는 업체가 먼저, 긴급 중단만 있는 업체는 뒤
    expect(result.items.map((item) => item.partnerId)).toEqual([
      shop.partner.id,
      paused.partner.id,
    ]);

    const [shopItem, pausedItem] = result.items;
    expect(shopItem).toMatchObject({
      partnerName: shop.partner.name,
      failed: 1,
      manualReview: 1,
      retrying: 1,
      paused: 0,
      oldestSince: '2026-12-10T01:00:00.000Z',
    });
    expect(shopItem.refs).toEqual([
      {
        exchangeId: failed.exchangeId,
        jobId: failed.jobId,
        kind: PartnerJobAbnormalKind.FAILED,
        lastErrorCode: 'JOB_TYPE_MISMATCH',
        attemptCount: 1,
        since: '2026-12-10T01:00:00.000Z',
      },
      {
        exchangeId: review.exchangeId,
        jobId: review.jobId,
        kind: PartnerJobAbnormalKind.MANUAL_REVIEW,
        lastErrorCode: 'RECONCILIATION_REQUIRED',
        attemptCount: 21,
        since: '2026-12-10T02:00:00.000Z',
      },
      {
        exchangeId: retrying.exchangeId,
        jobId: retrying.jobId,
        kind: PartnerJobAbnormalKind.RETRYING,
        lastErrorCode: 'WORKER_EXCEPTION',
        attemptCount: 3,
        since: '2026-12-10T03:00:00.000Z',
      },
    ]);

    expect(pausedItem).toMatchObject({ failed: 0, paused: 1 });
    expect(pausedItem.refs.map((ref) => ref.exchangeId)).toEqual([
      held.exchangeId,
    ]);
  });

  it('이상이 없으면 빈 목록과 0을 돌려준다', async () => {
    const ds = await resetIntegrationDb();
    await seedRedeemFixture(ds);
    const result = await new PartnerDashboardService(ds).getJobs(NOW);
    expect(result.items).toEqual([]);
    expect(result.total).toEqual({
      failed: 0,
      manualReview: 0,
      retrying: 0,
      paused: 0,
    });
  });
});
