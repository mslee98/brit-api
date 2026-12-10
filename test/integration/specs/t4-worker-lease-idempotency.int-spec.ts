/**
 * TQ-4: 지급 Outbox Worker — Lease 재획득 · 중복 실행 시 업체 변경 호출 1회 · CREDIT/DEBIT 혼선 회귀.
 * 실 Postgres(job 테이블 · FOR UPDATE SKIP LOCKED · fence)와 실제 Worker/Operations 코드를 쓴다.
 * 업체 HTTP만 FakeOperationsClient로 바꿔 호출 횟수를 센다.
 */
import { PartnerExchangeJobStatus } from '../../../src/modules/partners/domain/enums/partner-exchange-job-status.enum';
import { PartnerExchangeJobType } from '../../../src/modules/partners/domain/enums/partner-exchange-job-type.enum';
import { PartnerExchangeStatus } from '../../../src/modules/partners/domain/enums/partner-exchange-status.enum';
import { PartnerExchangeType } from '../../../src/modules/partners/domain/enums/partner-exchange-type.enum';
import { PartnerExternalResultStatus } from '../../../src/modules/partners/domain/enums/partner-external-result-status.enum';
import { PartnerExchangeJobEntity } from '../../../src/modules/partners/infrastructure/entities/partner-exchange-job.entity';
import { PartnerExchangeEntity } from '../../../src/modules/partners/infrastructure/entities/partner-exchange.entity';
import { JOB_TYPE_MISMATCH_ERROR } from '../../../src/modules/partners/partner-exchange-jobs.worker';
import { seedRedeemFixture } from '../setup/fixtures';
import {
  destroySharedIntegrationDataSource,
  resetIntegrationDb,
} from '../setup/harness';
import {
  countMutationAttempts,
  createWorkerIntContext,
  enableOperations,
  expireJobLease,
  seedMutationReadyExchange,
} from '../setup/worker-int';

describe('T4 Worker Lease · 멱등 (partner_exchange_jobs)', () => {
  afterAll(async () => {
    await destroySharedIntegrationDataSource();
  });

  it('T4-a 워커 3개가 동시에 돌아도 job마다 업체 변경 호출은 정확히 1번', async () => {
    const ds = await resetIntegrationDb();
    const ctx = createWorkerIntContext(ds);
    const fixture = await seedRedeemFixture(ds);
    await enableOperations(ds, fixture);
    const seeded = [];
    for (let i = 0; i < 5; i += 1) {
      seeded.push(
        await seedMutationReadyExchange(ds, fixture, {
          exchangeType:
            i % 2 === 0
              ? PartnerExchangeType.CHARGE
              : PartnerExchangeType.REDEEM,
          jobType:
            i % 2 === 0
              ? PartnerExchangeJobType.CREDIT
              : PartnerExchangeJobType.DEBIT,
        }),
      );
    }

    const workers = [
      ctx.createWorker(),
      ctx.createWorker(),
      ctx.createWorker(),
    ];
    await Promise.all(workers.map((w) => w.processBatch()));

    const posts = ctx.fakeClient.posts();
    expect(posts).toHaveLength(5);
    expect(new Set(posts.map((p) => p.exchangeId)).size).toBe(5);

    for (const { exchange, job } of seeded) {
      const counts = await countMutationAttempts(ds, exchange.id);
      expect(counts.credit + counts.debit).toBe(1);
      const fresh = await ds
        .getRepository(PartnerExchangeJobEntity)
        .findOneOrFail({ where: { id: job.id } });
      expect(fresh.attemptCount).toBe(1);
      expect(fresh.fenceToken).toBe('1');
    }
  });

  it('T4-b Lease가 만료되면 다른 워커가 재획득하고, 이미 보낸 변경 호출은 다시 보내지 않고 STATUS만 한다', async () => {
    const ds = await resetIntegrationDb();
    const ctx = createWorkerIntContext(ds);
    const fixture = await seedRedeemFixture(ds);
    await enableOperations(ds, fixture);
    const { exchange, job } = await seedMutationReadyExchange(ds, fixture, {
      exchangeType: PartnerExchangeType.CHARGE,
      jobType: PartnerExchangeJobType.CREDIT,
    });
    ctx.fakeClient.getStatus = PartnerExternalResultStatus.UNKNOWN;

    const workerA = ctx.createWorker();
    const workerB = ctx.createWorker();

    // A: CREDIT을 보내는 도중 멈춤 (Attempt 선기록 · Exchange PARTNER_PROCESSING은 커밋됨)
    const reached = ctx.fakeClient.holdNextPost();
    const runA = workerA.processBatch();
    await reached;

    // A가 멈춘 사이 Lease 만료 → B가 재획득
    await expireJobLease(ds, job.id);
    await workerB.processBatch();

    const afterB = await ds
      .getRepository(PartnerExchangeJobEntity)
      .findOneOrFail({ where: { id: job.id } });
    expect(afterB.fenceToken).toBe('2');
    expect(afterB.attemptCount).toBe(2);
    expect(afterB.status).toBe(PartnerExchangeJobStatus.PENDING);
    expect(afterB.lastErrorCode).toBe('EXTERNAL_UNKNOWN');

    // A가 뒤늦게 응답을 받아도 fence가 달라 job을 덮어쓰지 못한다
    ctx.fakeClient.releaseHeldPost();
    await runA;

    expect(ctx.fakeClient.posts()).toHaveLength(1);
    expect(ctx.fakeClient.gets()).toHaveLength(1);
    const counts = await countMutationAttempts(ds, exchange.id);
    expect(counts).toEqual({ credit: 1, debit: 0, status: 1 });

    const final = await ds
      .getRepository(PartnerExchangeJobEntity)
      .findOneOrFail({ where: { id: job.id } });
    expect(final.fenceToken).toBe('2');
    expect(final.status).toBe(PartnerExchangeJobStatus.PENDING);
    expect(final.lastErrorCode).toBe('EXTERNAL_UNKNOWN');
    expect(final.lockedBy).toBeNull();
  });

  it('T4-c 지난 fence로는 job을 완료·재예약할 수 없다', async () => {
    const ds = await resetIntegrationDb();
    const ctx = createWorkerIntContext(ds);
    const fixture = await seedRedeemFixture(ds);
    const { job } = await seedMutationReadyExchange(ds, fixture, {
      exchangeType: PartnerExchangeType.CHARGE,
      jobType: PartnerExchangeJobType.CREDIT,
    });
    await ds.getRepository(PartnerExchangeJobEntity).update(job.id, {
      status: PartnerExchangeJobStatus.CLAIMED,
      lockedBy: 'worker-new',
      fenceToken: '3',
    });

    await expect(
      ctx.jobsService.markCompleted(job.id, 'worker-old', '2'),
    ).resolves.toBe(false);
    await expect(
      ctx.jobsService.reschedule(job.id, 'worker-new', '2', {
        jobType: PartnerExchangeJobType.STATUS_SYNC,
        status: PartnerExchangeJobStatus.PENDING,
        delayMs: 0,
        lastErrorCode: 'STALE',
      }),
    ).resolves.toBe(false);

    const fresh = await ds
      .getRepository(PartnerExchangeJobEntity)
      .findOneOrFail({ where: { id: job.id } });
    expect(fresh.status).toBe(PartnerExchangeJobStatus.CLAIMED);
    expect(fresh.lockedBy).toBe('worker-new');
    expect(fresh.lastErrorCode).toBeNull();

    await expect(
      ctx.jobsService.markCompleted(job.id, 'worker-new', '3'),
    ).resolves.toBe(true);
  });

  it('T4-d 같은 거래에 변경 호출이 동시에 두 번 들어와도 업체로는 한 번만 나간다', async () => {
    const ds = await resetIntegrationDb();
    const ctx = createWorkerIntContext(ds);
    const fixture = await seedRedeemFixture(ds);
    await enableOperations(ds, fixture);
    const { exchange } = await seedMutationReadyExchange(ds, fixture, {
      exchangeType: PartnerExchangeType.CHARGE,
      jobType: PartnerExchangeJobType.CREDIT,
    });

    const results = await Promise.all([
      ctx.operationsService.startPartnerCredit(exchange.id),
      ctx.operationsService.startPartnerCredit(exchange.id),
    ]);

    expect(ctx.fakeClient.posts()).toHaveLength(1);
    expect(results.filter((r) => r.skipped)).toHaveLength(1);
    const counts = await countMutationAttempts(ds, exchange.id);
    expect(counts.credit).toBe(1);
  });

  it('T4-e 첫 실행이 STATUS_SYNC로 바뀐 REDEEM도 DEBIT을 한 번 보낸다 (CREDIT·STATUS 먼저 금지)', async () => {
    const ds = await resetIntegrationDb();
    const ctx = createWorkerIntContext(ds);
    const fixture = await seedRedeemFixture(ds);
    await enableOperations(ds, fixture);
    const { exchange, job } = await seedMutationReadyExchange(ds, fixture, {
      exchangeType: PartnerExchangeType.REDEEM,
      jobType: PartnerExchangeJobType.STATUS_SYNC,
    });

    await ctx.createWorker().processBatch();

    expect(ctx.fakeClient.gets()).toHaveLength(0);
    expect(ctx.fakeClient.posts()).toEqual([
      expect.objectContaining({ operation: 'DEBIT', exchangeId: exchange.id }),
    ]);
    const counts = await countMutationAttempts(ds, exchange.id);
    expect(counts).toEqual({ credit: 0, debit: 1, status: 0 });

    // 두 번째 실행부터는 결과를 모르는 상태 → STATUS만, DEBIT 재전송 없음
    await ds
      .getRepository(PartnerExchangeJobEntity)
      .update(job.id, { nextRunAt: new Date(Date.now() - 1_000) });
    await ctx.createWorker().processBatch();
    expect(ctx.fakeClient.posts()).toHaveLength(1);
    expect(ctx.fakeClient.gets()).toHaveLength(1);
  });

  it('T4-f job 라벨(DEBIT)과 거래 종류(CHARGE)가 어긋나면 아무것도 보내지 않고 운영 확인으로 넘긴다', async () => {
    const ds = await resetIntegrationDb();
    const ctx = createWorkerIntContext(ds);
    const fixture = await seedRedeemFixture(ds);
    await enableOperations(ds, fixture);
    const { exchange, job } = await seedMutationReadyExchange(ds, fixture, {
      exchangeType: PartnerExchangeType.CHARGE,
      jobType: PartnerExchangeJobType.DEBIT,
    });

    await ctx.createWorker().processBatch();

    expect(ctx.fakeClient.calls).toHaveLength(0);
    const counts = await countMutationAttempts(ds, exchange.id);
    expect(counts).toEqual({ credit: 0, debit: 0, status: 0 });

    const freshJob = await ds
      .getRepository(PartnerExchangeJobEntity)
      .findOneOrFail({ where: { id: job.id } });
    expect(freshJob.status).toBe(PartnerExchangeJobStatus.FAILED);
    expect(freshJob.lastErrorCode).toBe(JOB_TYPE_MISMATCH_ERROR);

    const freshExchange = await ds
      .getRepository(PartnerExchangeEntity)
      .findOneOrFail({ where: { id: exchange.id } });
    expect(freshExchange.status).toBe(
      PartnerExchangeStatus.RECONCILIATION_REQUIRED,
    );
    expect(ctx.notifyReconRequired).toHaveBeenCalledTimes(1);
    // AD-8: 작업 자체가 멈췄다는 알림도 함께 (거래 기준 1건)
    expect(ctx.notifyJobAbnormal).toHaveBeenCalledWith(
      expect.objectContaining({
        partnerId: fixture.partner.id,
        exchangeId: exchange.id,
        jobId: job.id,
        reason: 'JOB_TYPE_MISMATCH',
      }),
    );
  });
});
