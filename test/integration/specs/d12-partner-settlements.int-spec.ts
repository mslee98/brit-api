/**
 * D12 (AD-7 B): 업체 정산 — 정산서 생성·누락 기간 복구·최초 정산·이월·중복 방지·지연 발행 유예,
 * 입금 배분·부분/일괄/초과 입금, 취소·무효·재정산, 송금 중복 방지·멱등(request_hash),
 * 정산 정책 이관, 받을 돈 집계를 실제 Postgres로 검증한다.
 */
import { mkdtemp, readdir, rm } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import type { Readable } from 'stream';
import { DataSource } from 'typeorm';

import { SEED_PARTNER_SETTLEMENT_POLICIES_SQL } from '../../../src/database/migrations/1753710000000-AddPartnerSettlements';
import { BACKFILL_PARTNER_SETTLEMENT_REFUNDS_SQL } from '../../../src/database/migrations/1753740000000-SettlementHardening';
import { PartnerDashboardService } from '../../../src/modules/dashboards/partner-dashboard.service';
import { PartnerSettlementAllocationStatus } from '../../../src/modules/partners/domain/enums/partner-settlement-allocation-status.enum';
import { PartnerSettlementCycle } from '../../../src/modules/partners/domain/enums/partner-settlement-cycle.enum';
import { PartnerSettlementDepositStatus } from '../../../src/modules/partners/domain/enums/partner-settlement-deposit-status.enum';
import { PartnerSettlementPolicySource } from '../../../src/modules/partners/domain/enums/partner-settlement-policy-source.enum';
import { PartnerSettlementStatementStatus } from '../../../src/modules/partners/domain/enums/partner-settlement-statement-status.enum';
import { PartnerSettlementVoidReason } from '../../../src/modules/partners/domain/enums/partner-settlement-void-reason.enum';
import { PartnerSettlementStatementResponseDto } from '../../../src/modules/partners/dto/partner-settlement-response.dto';
import { PartnerSettlementPolicyEntity } from '../../../src/modules/partners/infrastructure/entities/partner-settlement-policy.entity';
import { PartnerSettlementStatementEntity } from '../../../src/modules/partners/infrastructure/entities/partner-settlement-statement.entity';
import { seedDashboardPolicy } from '../setup/dashboard-fixtures';
import { RedeemFixture, seedRedeemFixture } from '../setup/fixtures';
import {
  destroySharedIntegrationDataSource,
  resetIntegrationDb,
} from '../setup/harness';
import {
  accrualStatuses,
  bankDeposit,
  createSettlementServices,
  seedAccrualAt,
  seedFeePolicy,
  startSettlementAt,
  uploadFile,
  usdtDeposit,
} from '../setup/settlement-int';
import { PartnerFeeTarget } from '../../../src/modules/partners/domain/enums/partner-fee-target.enum';

/** 2026-12-11 10:00 KST — 일 정산이면 12-10 하루(KST)가 마감된 상태 */
const NOW = new Date('2026-12-11T01:00:00.000Z');
const PERIOD_START = '2026-12-09T15:00:00.000Z';
const PERIOD_END = '2026-12-10T15:00:00.000Z';
/** 정산 적용 시각 — 시드 수수료보다 앞이라 최초 정산이 생기지 않는다 */
const SETTLEMENT_START = '2026-12-01T00:00:00.000Z';
/** 기간 끝에서 10시간 뒤 발행 → 늦은 발행이라 기한 = 발행 + 3일 */
const LATE_DUE_AT = '2026-12-14T01:00:00.000Z';
const ORIGINAL_DUE_AT = '2026-12-13T15:00:00.000Z';

type Seeded = {
  ds: DataSource;
  shop: RedeemFixture;
  actor: { userId: string; ipAddress: null };
  /** A·B·C 마감 기간(12-10 KST) · D 기간 뒤(12-11) */
  exchanges: { a: string; b: string; c: string; d: string };
};

async function seedShop(): Promise<Seeded> {
  const ds = await resetIntegrationDb();
  const shop = await seedRedeemFixture(ds);
  const policy = await seedFeePolicy(ds, shop);
  await startSettlementAt(ds, shop.partner.id, SETTLEMENT_START);
  const a = await seedAccrualAt(
    ds,
    shop,
    policy,
    '2026-12-10T01:00:00.000Z',
    '1000',
  );
  const b = await seedAccrualAt(
    ds,
    shop,
    policy,
    '2026-12-10T03:00:00.000Z',
    '2000',
  );
  const c = await seedAccrualAt(
    ds,
    shop,
    policy,
    '2026-12-10T14:00:00.000Z',
    '3000',
  );
  const d = await seedAccrualAt(
    ds,
    shop,
    policy,
    '2026-12-11T00:30:00.000Z',
    '4000',
  );
  return {
    ds,
    shop,
    actor: { userId: shop.user.id, ipAddress: null },
    exchanges: { a: a.id, b: b.id, c: c.id, d: d.id },
  };
}

function codeOf(code: string) {
  return { response: { code } };
}

describe('D12 업체 정산 (실제 SQL)', () => {
  afterAll(async () => {
    await destroySharedIntegrationDataSource();
  });

  it('일 정산: 마감 기간은 당기, 기간 뒤는 남긴다 · 늦은 발행은 기한을 미룬다 · 재실행은 만들지 않는다', async () => {
    const { ds, shop, exchanges } = await seedShop();
    const { statements } = createSettlementServices(ds);

    const [created, ...rest] = await statements.generateScheduled(
      shop.partner.id,
      NOW,
    );
    expect(rest).toEqual([]);
    expect(created).toMatchObject({
      periodStart: new Date(PERIOD_START),
      periodEnd: new Date(PERIOD_END),
      generationType: 'SCHEDULED',
      currentCount: 3,
      currentAmount: '6000',
      carriedCount: 0,
      carriedAmount: '0',
      totalAmount: '6000',
      status: PartnerSettlementStatementStatus.ISSUED,
    });
    // 원래 기한 = 기간 끝 + 3일. 10시간 늦게 발행했으니 실제 기한은 발행 + 3일
    expect(created.originalDueAt.toISOString()).toBe(ORIGINAL_DUE_AT);
    expect(created.dueAt.toISOString()).toBe(LATE_DUE_AT);

    const detail = await statements.getDetail(shop.partner.id, created.id, NOW);
    expect(
      detail.items.map((item) => [item.partnerExchangeId, item.isCarriedOver]),
    ).toEqual([
      [exchanges.a, false],
      [exchanges.b, false],
      [exchanges.c, false],
    ]);
    expect(detail.events.map((event) => event.action)).toEqual([
      'STATEMENT_CREATED',
    ]);

    // 같은 기간 재실행 — 새로 만들지 않는다
    expect(await statements.generateScheduled(shop.partner.id, NOW)).toEqual(
      [],
    );
    // 정산서 전 수수료(D)는 그대로 ACCRUED
    expect(await accrualStatuses(ds, [exchanges.d])).toEqual(['ACCRUED']);
  });

  it('동시에 두 번 돌려도 정산서는 하나, 수수료는 한 정산서에만 들어간다', async () => {
    const { ds, shop } = await seedShop();
    const { statements, policies } = createSettlementServices(ds);
    // 운영처럼 정산 정책 행이 이미 있는 상태 (기본 정책 INSERT가 우연히 줄 세우지 않게)
    await policies.getCurrent(shop.partner.id);

    // 커넥션 풀(5)만큼 동시에 — 경합이 실제로 생기게
    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        statements.generateScheduled(shop.partner.id, NOW),
      ),
    );
    expect(results.flat()).toHaveLength(1);

    const [{ statements: count, items }]: Array<{
      statements: number;
      items: number;
    }> = await ds.query(
      `SELECT
         (SELECT COUNT(*)::int FROM partner_settlement_statements) AS statements,
         (SELECT COUNT(*)::int FROM partner_settlement_statement_items) AS items`,
    );
    expect({ count, items }).toEqual({ count: 1, items: 3 });
  });

  it('정산 정책을 바꿔도 이미 만든 정산서의 snapshot·기한은 그대로', async () => {
    const { ds, shop, actor } = await seedShop();
    const { statements, policies } = createSettlementServices(ds);
    const [created] = await statements.generateScheduled(shop.partner.id, NOW);

    const changed = await policies.change(
      actor.userId,
      shop.partner.id,
      {
        cycle: PartnerSettlementCycle.WEEKLY,
        weekday: 1,
        cutoffHour: 6,
        paymentDueDays: 10,
        reason: '계약 변경으로 주 정산',
      },
      null,
    );
    expect(changed).toMatchObject({
      cycle: PartnerSettlementCycle.WEEKLY,
      source: PartnerSettlementPolicySource.ADMIN,
      isCurrent: true,
    });
    expect(await policies.listHistory(shop.partner.id)).toHaveLength(2);

    const reloaded = await ds
      .getRepository(PartnerSettlementStatementEntity)
      .findOneByOrFail({ id: created.id });
    expect(reloaded.policySnapshot).toMatchObject({
      cycle: PartnerSettlementCycle.DAILY,
      paymentDueDays: 3,
    });
    expect(reloaded.dueAt.toISOString()).toBe(LATE_DUE_AT);
    expect(reloaded.originalDueAt.toISOString()).toBe(ORIGINAL_DUE_AT);

    // 주기별 필수 값이 없으면 거부
    await expect(
      policies.change(
        actor.userId,
        shop.partner.id,
        {
          cycle: PartnerSettlementCycle.MONTHLY,
          cutoffHour: 0,
          paymentDueDays: 3,
          reason: '월 정산 전환',
        },
        null,
      ),
    ).rejects.toMatchObject(codeOf('PARTNER_SETTLEMENT_POLICY_INVALID'));
  });

  it('부분 입금 → 잔액 유지 · 일괄 입금 · 전액이면 정산 완료 · 초과분은 미배분으로 남는다', async () => {
    const { ds, shop, actor, exchanges } = await seedShop();
    const { statements, deposits } = createSettlementServices(ds);
    const s1 = (await statements.generateScheduled(shop.partner.id, NOW))[0];
    // 수동: 마지막 정산서 끝 ~ 지금 (D 4000)
    const s2 = await statements.createManual(
      actor.userId,
      shop.partner.id,
      NOW,
      null,
      NOW,
    );
    expect(s2).toMatchObject({
      periodStart: PERIOD_END,
      currentCount: 1,
      carriedCount: 0,
      totalAmount: '4000',
    });

    // 부분 입금 2500 → S1 일부 입금
    const first = await deposits.record(
      actor,
      shop.partner.id,
      bankDeposit('2500', {
        allocations: [{ statementId: s1.id, krwAmount: '2500' }],
      }),
      'key-1',
      NOW,
    );
    expect(first.unallocatedKrwAmount).toBe('0');
    let s1Detail = await statements.getDetail(shop.partner.id, s1.id, NOW);
    expect(s1Detail).toMatchObject({
      status: PartnerSettlementStatementStatus.PARTIALLY_PAID,
      paidAmount: '2500',
      outstandingAmount: '3500',
    });
    expect(await accrualStatuses(ds, [exchanges.a, exchanges.b])).toEqual([
      'ACCRUED',
      'ACCRUED',
    ]);

    // USDT 6 × 1400 = 8400 — S1 잔액 3500 + S2 4000 일괄, 900 초과
    const second = await deposits.record(
      actor,
      shop.partner.id,
      usdtDeposit({
        assetAmount: '6',
        allocations: [
          { statementId: s1.id, krwAmount: '3500' },
          { statementId: s2.id, krwAmount: '4000' },
        ],
      }),
      'key-2',
      NOW,
    );
    expect(second).toMatchObject({
      krwAmount: '8400',
      allocatedKrwAmount: '7500',
      unallocatedKrwAmount: '900',
    });
    s1Detail = await statements.getDetail(shop.partner.id, s1.id, NOW);
    expect(s1Detail.status).toBe(PartnerSettlementStatementStatus.PAID);
    expect(s1Detail.paidAt).not.toBeNull();
    expect(
      (await statements.getDetail(shop.partner.id, s2.id, NOW)).status,
    ).toBe(PartnerSettlementStatementStatus.PAID);
    expect(
      await accrualStatuses(ds, [
        exchanges.a,
        exchanges.b,
        exchanges.c,
        exchanges.d,
      ]),
    ).toEqual(['SETTLED', 'SETTLED', 'SETTLED', 'SETTLED']);

    // 정산서 잔액보다 많이 배분할 수 없다
    await expect(
      deposits.allocate(actor, shop.partner.id, second.id, {
        allocations: [{ statementId: s2.id, krwAmount: '1' }],
      }),
    ).rejects.toMatchObject(
      codeOf('PARTNER_SETTLEMENT_ALLOCATION_EXCEEDS_STATEMENT'),
    );

    // 반환 기록은 미배분 안에서만
    await expect(
      deposits.recordRefund(actor, shop.partner.id, second.id, {
        krwAmount: '901',
        refundedAt: '2026-12-11T02:00:00.000Z',
        reason: '초과 입금 반환',
      }),
    ).rejects.toMatchObject(
      codeOf('PARTNER_SETTLEMENT_REFUND_EXCEEDS_UNALLOCATED'),
    );
    const refunded = await deposits.recordRefund(
      actor,
      shop.partner.id,
      second.id,
      {
        krwAmount: '900',
        refundedAt: '2026-12-11T02:00:00.000Z',
        reference: 'refund-tx',
        reason: '초과 입금 반환',
      },
    );
    expect(refunded).toMatchObject({
      refundedKrwAmount: '900',
      unallocatedKrwAmount: '0',
      status: PartnerSettlementDepositStatus.CONFIRMED,
    });
  });

  it('배분 취소·입금 확인 취소: 정산서와 수수료 상태가 되돌아가고 기록은 남는다', async () => {
    const { ds, shop, actor, exchanges } = await seedShop();
    const { statements, deposits } = createSettlementServices(ds);
    const s1 = (await statements.generateScheduled(shop.partner.id, NOW))[0];

    const deposit = await deposits.record(
      actor,
      shop.partner.id,
      bankDeposit('6000', {
        allocations: [{ statementId: s1.id, krwAmount: '6000' }],
      }),
      'key-cancel',
      NOW,
    );
    expect(await accrualStatuses(ds, [exchanges.a])).toEqual(['SETTLED']);

    // 정산 완료 취소 → 입금 대기, 수수료 ACCRUED
    const canceled = await deposits.cancelAllocation(
      actor,
      shop.partner.id,
      deposit.allocations[0].id,
      { reason: '다른 정산서 입금이었음' },
    );
    expect(canceled.status).toBe(PartnerSettlementAllocationStatus.CANCELED);
    expect(
      (await statements.getDetail(shop.partner.id, s1.id, NOW)).status,
    ).toBe(PartnerSettlementStatementStatus.ISSUED);
    expect(await accrualStatuses(ds, [exchanges.a, exchanges.b])).toEqual([
      'ACCRUED',
      'ACCRUED',
    ]);
    await expect(
      deposits.cancelAllocation(
        actor,
        shop.partner.id,
        deposit.allocations[0].id,
        {
          reason: '두 번 취소',
        },
      ),
    ).rejects.toMatchObject(codeOf('PARTNER_SETTLEMENT_ALLOCATION_CANCELED'));

    // 다시 배분 후 입금 확인 취소 → 배분 연쇄 취소, 입금 행·배분 행은 남는다
    await deposits.allocate(actor, shop.partner.id, deposit.id, {
      allocations: [{ statementId: s1.id, krwAmount: '4000' }],
    });
    const voided = await deposits.cancelDeposit(
      actor,
      shop.partner.id,
      deposit.id,
      {
        reason: '입금액을 잘못 입력함',
      },
    );
    expect(voided).toMatchObject({
      status: PartnerSettlementDepositStatus.CANCELED,
      allocatedKrwAmount: '0',
      unallocatedKrwAmount: '0',
    });
    expect(voided.allocations.map((row) => row.status)).toEqual([
      PartnerSettlementAllocationStatus.CANCELED,
      PartnerSettlementAllocationStatus.CANCELED,
    ]);
    expect(voided.events.map((event) => event.action)).toEqual(
      expect.arrayContaining([
        'DEPOSIT_RECORDED',
        'DEPOSIT_CANCELED',
        'ALLOCATION_CANCELED',
      ]),
    );
    expect(
      (await statements.getDetail(shop.partner.id, s1.id, NOW)).status,
    ).toBe(PartnerSettlementStatementStatus.ISSUED);
  });

  it('무효: 배분이 있으면 거부 → 배분 취소 후 무효 → 풀린 수수료는 다음 정산서에 이월', async () => {
    const { ds, shop, actor, exchanges } = await seedShop();
    const { statements, deposits } = createSettlementServices(ds);
    const s1 = (await statements.generateScheduled(shop.partner.id, NOW))[0];
    const deposit = await deposits.record(
      actor,
      shop.partner.id,
      bankDeposit('1000', {
        allocations: [{ statementId: s1.id, krwAmount: '1000' }],
      }),
      'key-void',
      NOW,
    );

    const voidDto = {
      reasonCode: PartnerSettlementVoidReason.WRONG_PERIOD,
      reason: '기간을 잘못 잡음',
    };
    await expect(
      statements.voidStatement(
        actor.userId,
        shop.partner.id,
        s1.id,
        voidDto,
        null,
        NOW,
      ),
    ).rejects.toMatchObject(
      codeOf('PARTNER_SETTLEMENT_STATEMENT_HAS_ALLOCATIONS'),
    );

    await deposits.cancelAllocation(
      actor,
      shop.partner.id,
      deposit.allocations[0].id,
      {
        reason: '무효 처리 전 배분 취소',
      },
    );
    const voided = await statements.voidStatement(
      actor.userId,
      shop.partner.id,
      s1.id,
      voidDto,
      null,
      NOW,
    );
    expect(voided).toMatchObject({
      status: PartnerSettlementStatementStatus.VOID,
      outstandingAmount: '0',
      voidReasonCode: PartnerSettlementVoidReason.WRONG_PERIOD,
    });
    // 귀속 이력은 남고 풀렸다고 표시된다
    const detail = await statements.getDetail(shop.partner.id, s1.id, NOW);
    expect(detail.items.every((item) => item.releasedAt !== null)).toBe(true);

    // 무효 정산서에는 배분할 수 없다
    await expect(
      deposits.allocate(actor, shop.partner.id, deposit.id, {
        allocations: [{ statementId: s1.id, krwAmount: '1000' }],
      }),
    ).rejects.toMatchObject(codeOf('PARTNER_SETTLEMENT_STATEMENT_VOIDED'));

    // 스케줄러는 무효로 만든 기간을 다시 만들지 않는다
    expect(await statements.generateScheduled(shop.partner.id, NOW)).toEqual(
      [],
    );
    // 관리자는 같은 기간을 수동으로 다시 묶을 수 있고, A·B·C가 다시 들어간다
    const again = await statements.createManual(
      actor.userId,
      shop.partner.id,
      new Date(PERIOD_END),
      null,
      NOW,
    );
    expect(again).toMatchObject({
      periodEnd: PERIOD_END,
      totalAmount: '6000',
      currentCount: 3,
    });
    // 다음 수동 정산서에는 D만 (A·B·C 중복 없음)
    const next = await statements.createManual(
      actor.userId,
      shop.partner.id,
      NOW,
      null,
      NOW,
    );
    expect(next).toMatchObject({
      totalAmount: '4000',
      currentCount: 1,
      carriedCount: 0,
    });
    expect(await accrualStatuses(ds, [exchanges.a])).toEqual(['ACCRUED']);

    // 더 정산할 게 없으면 수동 생성은 거부
    await expect(
      statements.createManual(actor.userId, shop.partner.id, NOW, null, NOW),
    ).rejects.toMatchObject(codeOf('PARTNER_SETTLEMENT_PERIOD_INVALID'));
  });

  it('0원 수수료만 묶인 정산서는 입금 없이 바로 정산 완료', async () => {
    const ds = await resetIntegrationDb();
    const shop = await seedRedeemFixture(ds);
    const policy = await seedFeePolicy(ds, shop);
    await startSettlementAt(ds, shop.partner.id, SETTLEMENT_START);
    const zero = await seedAccrualAt(
      ds,
      shop,
      policy,
      '2026-12-10T03:00:00.000Z',
      '0',
    );
    const { statements } = createSettlementServices(ds);

    const [statement] = await statements.generateScheduled(
      shop.partner.id,
      NOW,
    );
    expect(
      PartnerSettlementStatementResponseDto.from(statement, NOW),
    ).toMatchObject({
      totalAmount: '0',
      outstandingAmount: '0',
      status: PartnerSettlementStatementStatus.PAID,
      isOverdue: false,
    });
    expect(statement.paidAt).toEqual(NOW);
    expect(await accrualStatuses(ds, [zero.id])).toEqual(['SETTLED']);
  });

  it('무효로 풀린 수수료는 다음 기간 정산서에 이월로 들어간다', async () => {
    const { ds, shop, actor } = await seedShop();
    const { statements } = createSettlementServices(ds);
    const s1 = (await statements.generateScheduled(shop.partner.id, NOW))[0];
    await statements.voidStatement(
      actor.userId,
      shop.partner.id,
      s1.id,
      {
        reasonCode: PartnerSettlementVoidReason.DUPLICATE,
        reason: '중복 생성 테스트',
      },
      null,
      NOW,
    );
    // 다음 날 마감 — 12-11 하루(D)는 당기, 풀린 A·B·C는 이월
    const tomorrow = new Date('2026-12-12T01:00:00.000Z');
    const [next] = await statements.generateScheduled(
      shop.partner.id,
      tomorrow,
    );
    expect(next).toMatchObject({
      currentCount: 1,
      currentAmount: '4000',
      carriedCount: 3,
      carriedAmount: '6000',
      totalAmount: '10000',
    });
  });

  it('같은 체인 송금은 한 번만 · 이벤트 번호가 다르면 별개 · 같은 키는 같은 결과 · 취소 후 재등록 가능', async () => {
    const { ds, shop, actor } = await seedShop();
    const { deposits } = createSettlementServices(ds);

    const first = await deposits.record(
      actor,
      shop.partner.id,
      usdtDeposit(),
      'key-a',
      NOW,
    );
    // 같은 키 재요청 → 같은 입금
    const replay = await deposits.record(
      actor,
      shop.partner.id,
      usdtDeposit(),
      'key-a',
      NOW,
    );
    expect(replay.id).toBe(first.id);

    // 0x를 붙여도 같은 송금 (EVM 표기)
    await expect(
      deposits.record(
        actor,
        shop.partner.id,
        usdtDeposit({ txHash: `0x${'a'.repeat(64)}` }),
        'key-0x',
        NOW,
      ),
    ).rejects.toMatchObject(
      codeOf('PARTNER_SETTLEMENT_DEPOSIT_DUPLICATE_TRANSFER'),
    );

    // 대문자 TXID도 같은 송금
    await expect(
      deposits.record(
        actor,
        shop.partner.id,
        usdtDeposit({ txHash: 'A'.repeat(64) }),
        'key-b',
        NOW,
      ),
    ).rejects.toMatchObject(
      codeOf('PARTNER_SETTLEMENT_DEPOSIT_DUPLICATE_TRANSFER'),
    );

    // 같은 트랜잭션 안 다른 Transfer 이벤트
    const otherEvent = await deposits.record(
      actor,
      shop.partner.id,
      usdtDeposit({ eventIndex: 1 }),
      'key-c',
      NOW,
    );
    expect(otherEvent.id).not.toBe(first.id);

    // 원화 환산이 수량 × 환율과 다르면 거부
    await expect(
      deposits.record(
        actor,
        shop.partner.id,
        usdtDeposit({ txHash: 'b'.repeat(64), krwAmount: '1401' }),
        'key-d',
        NOW,
      ),
    ).rejects.toMatchObject(codeOf('PARTNER_SETTLEMENT_DEPOSIT_INVALID'));

    // 키 없이는 받지 않는다
    await expect(
      deposits.record(actor, shop.partner.id, usdtDeposit(), undefined, NOW),
    ).rejects.toMatchObject(
      codeOf('PARTNER_SETTLEMENT_IDEMPOTENCY_KEY_REQUIRED'),
    );

    // 입금 확인 취소 후에는 같은 송금을 바르게 다시 등록할 수 있다
    await deposits.cancelDeposit(actor, shop.partner.id, first.id, {
      reason: '환율을 잘못 입력함',
    });
    const corrected = await deposits.record(
      actor,
      shop.partner.id,
      usdtDeposit({ exchangeRate: '1450' }),
      'key-e',
      NOW,
    );
    expect(corrected.krwAmount).toBe('1450');
  });

  it('스케줄러가 멈췄던 기간은 이월이 아니라 기간마다 순서대로 만든다 · 재실행은 만들지 않는다', async () => {
    const ds = await resetIntegrationDb();
    const shop = await seedRedeemFixture(ds);
    const policy = await seedFeePolicy(ds, shop);
    await startSettlementAt(ds, shop.partner.id, SETTLEMENT_START);
    // 12-08·12-09·12-10(KST) 하루씩, 그 사이 스케줄러는 한 번도 돌지 않았다
    await seedAccrualAt(ds, shop, policy, '2026-12-08T03:00:00.000Z', '1000');
    await seedAccrualAt(ds, shop, policy, '2026-12-09T03:00:00.000Z', '2000');
    await seedAccrualAt(ds, shop, policy, '2026-12-10T03:00:00.000Z', '3000');
    const { statements } = createSettlementServices(ds);

    const created = await statements.generateScheduled(shop.partner.id, NOW);
    expect(
      created.map((statement) => ({
        periodStart: statement.periodStart.toISOString(),
        periodEnd: statement.periodEnd.toISOString(),
        generationType: statement.generationType,
        totalAmount: statement.totalAmount,
        carriedCount: statement.carriedCount,
      })),
    ).toEqual([
      {
        periodStart: '2026-12-07T15:00:00.000Z',
        periodEnd: '2026-12-08T15:00:00.000Z',
        generationType: 'SCHEDULED',
        totalAmount: '1000',
        carriedCount: 0,
      },
      {
        periodStart: '2026-12-08T15:00:00.000Z',
        periodEnd: '2026-12-09T15:00:00.000Z',
        generationType: 'SCHEDULED',
        totalAmount: '2000',
        carriedCount: 0,
      },
      {
        periodStart: PERIOD_START,
        periodEnd: PERIOD_END,
        generationType: 'SCHEDULED',
        totalAmount: '3000',
        carriedCount: 0,
      },
    ]);
    // 지난 기간 정산서도 업체가 이미 지난 기한을 받지 않는다
    for (const statement of created) {
      expect(
        PartnerSettlementStatementResponseDto.from(statement, NOW).isOverdue,
      ).toBe(false);
    }
    expect(created[0].originalDueAt.toISOString()).toBe(
      '2026-12-11T15:00:00.000Z',
    );
    expect(created[0].dueAt.toISOString()).toBe(LATE_DUE_AT);

    expect(await statements.generateScheduled(shop.partner.id, NOW)).toEqual(
      [],
    );
  });

  it('정산 적용 전 미정산 수수료는 최초 정산 한 장으로 따로 묶고, 그 뒤는 정기 정산', async () => {
    const ds = await resetIntegrationDb();
    const shop = await seedRedeemFixture(ds);
    const policy = await seedFeePolicy(ds, shop);
    // 12-09 14:00 KST에 정산 적용 → 최초 정산은 직전 경계(12-09 0시 KST)까지
    await startSettlementAt(ds, shop.partner.id, '2026-12-09T05:00:00.000Z');
    const old1 = await seedAccrualAt(
      ds,
      shop,
      policy,
      '2026-11-20T03:00:00.000Z',
      '500',
    );
    await seedAccrualAt(ds, shop, policy, '2026-12-08T03:00:00.000Z', '1000');
    await seedAccrualAt(ds, shop, policy, '2026-12-10T03:00:00.000Z', '3000');
    const { statements } = createSettlementServices(ds);

    const [initial, regular, ...rest] = await statements.generateScheduled(
      shop.partner.id,
      NOW,
    );
    expect(rest).toEqual([]);
    expect(initial).toMatchObject({
      generationType: 'INITIAL',
      periodStart: new Date('2026-11-20T03:00:00.000Z'),
      periodEnd: new Date('2026-12-08T15:00:00.000Z'),
      currentCount: 2,
      carriedCount: 0,
      totalAmount: '1500',
    });
    // 12-09(KST)은 수수료가 없어 건너뛰고 12-10 정기 정산
    expect(regular).toMatchObject({
      generationType: 'SCHEDULED',
      periodStart: new Date(PERIOD_START),
      periodEnd: new Date(PERIOD_END),
      currentCount: 1,
      carriedCount: 0,
      totalAmount: '3000',
    });
    const detail = await statements.getDetail(shop.partner.id, initial.id, NOW);
    expect(detail.items[0].partnerExchangeId).toBe(old1.id);
  });

  it('같은 Idempotency-Key로 내용이 다르면 409 · 같은 내용이면 처음 결과 · 다른 업체면 409', async () => {
    const { ds, shop, actor } = await seedShop();
    const { deposits } = createSettlementServices(ds);

    const first = await deposits.record(
      actor,
      shop.partner.id,
      usdtDeposit({ assetAmount: '100' }),
      'key-idem',
      NOW,
    );
    // 같은 키 · 같은 내용(TXID 0x 표기만 다름) → 처음 결과
    const replay = await deposits.record(
      actor,
      shop.partner.id,
      usdtDeposit({ assetAmount: '100', txHash: `0x${'A'.repeat(64)}` }),
      'key-idem',
      NOW,
    );
    expect(replay.id).toBe(first.id);

    // 같은 키 · 다른 수량 → 충돌 (처음 입금을 돌려주지 않는다)
    await expect(
      deposits.record(
        actor,
        shop.partner.id,
        usdtDeposit({ assetAmount: '150' }),
        'key-idem',
        NOW,
      ),
    ).rejects.toMatchObject(codeOf('IDEMPOTENCY_KEY_CONFLICT'));
    // 같은 키 · 다른 TXID → 충돌
    await expect(
      deposits.record(
        actor,
        shop.partner.id,
        usdtDeposit({ assetAmount: '100', txHash: 'c'.repeat(64) }),
        'key-idem',
        NOW,
      ),
    ).rejects.toMatchObject(codeOf('IDEMPOTENCY_KEY_CONFLICT'));

    // 다른 업체가 같은 키 → 충돌
    const other = await seedRedeemFixture(ds);
    await expect(
      deposits.record(
        actor,
        other.partner.id,
        usdtDeposit({ assetAmount: '100' }),
        'key-idem',
        NOW,
      ),
    ).rejects.toMatchObject(codeOf('IDEMPOTENCY_KEY_CONFLICT'));

    const [{ count }]: Array<{ count: number }> = await ds.query(
      `SELECT COUNT(*)::int AS count FROM partner_settlement_deposits`,
    );
    expect(count).toBe(1);
  });

  it('은행 거래번호는 업체·공백·대소문자가 달라도 한 번만 · 취소하면 다시 등록할 수 있다', async () => {
    const { ds, shop, actor } = await seedShop();
    const other = await seedRedeemFixture(ds);
    const { deposits } = createSettlementServices(ds);

    const first = await deposits.record(
      actor,
      shop.partner.id,
      bankDeposit('1000', { bankTransactionId: 'BANK-TX-1' }),
      'key-bank-1',
      NOW,
    );
    // 같은 법인 계좌 거래를 다른 업체 입금으로 또 등록할 수 없다 — 공백·대소문자만 달라도 같은 거래
    await expect(
      deposits.record(
        actor,
        other.partner.id,
        bankDeposit('1000', { bankTransactionId: ' bank-tx-1 ' }),
        'key-bank-2',
        NOW,
      ),
    ).rejects.toMatchObject(
      codeOf('PARTNER_SETTLEMENT_DEPOSIT_DUPLICATE_TRANSFER'),
    );

    await deposits.cancelDeposit(actor, shop.partner.id, first.id, {
      reason: '업체를 잘못 고름',
    });
    const moved = await deposits.record(
      actor,
      other.partner.id,
      bankDeposit('1000', { bankTransactionId: 'bank-TX-1' }),
      'key-bank-3',
      NOW,
    );
    expect(moved.partnerId).toBe(other.partner.id);
    expect(moved.bankTransactionId).toBe('BANK-TX-1');
  });

  it('반환은 건별로 남고 합계 캐시와 맞는다 · 옛 반환 이력은 이관 SQL로 옮긴다', async () => {
    const { ds, shop, actor } = await seedShop();
    const { deposits } = createSettlementServices(ds);
    const deposit = await deposits.record(
      actor,
      shop.partner.id,
      bankDeposit('5000'),
      'key-refunds',
      NOW,
    );

    await deposits.recordRefund(actor, shop.partner.id, deposit.id, {
      krwAmount: '1000',
      refundedAt: '2026-12-11T02:00:00.000Z',
      reference: 'REFUND-1',
      reason: '초과 입금 일부 반환',
    });
    const detail = await deposits.recordRefund(
      actor,
      shop.partner.id,
      deposit.id,
      {
        krwAmount: '1500',
        refundedAt: '2026-12-11T03:00:00.000Z',
        reason: '초과 입금 나머지 반환',
      },
    );
    expect(detail.refundedKrwAmount).toBe('2500');
    expect(
      detail.refunds.map((refund) => [
        refund.krwAmount,
        refund.refundedAt,
        refund.reference,
      ]),
    ).toEqual([
      ['1000', '2026-12-11T02:00:00.000Z', 'REFUND-1'],
      ['1500', '2026-12-11T03:00:00.000Z', null],
    ]);

    // 이관: 반환 행이 없던 시절의 이력만 남은 상태를 만들고 SQL로 옮긴다 (두 번 돌려도 한 번만)
    await ds.query(`DELETE FROM partner_settlement_refunds`);
    await ds.query(BACKFILL_PARTNER_SETTLEMENT_REFUNDS_SQL);
    await ds.query(BACKFILL_PARTNER_SETTLEMENT_REFUNDS_SQL);
    const backfilled = await deposits.getDetail(shop.partner.id, deposit.id);
    expect(
      backfilled.refunds.map((refund) => [
        refund.krwAmount,
        refund.reference,
        refund.reason,
      ]),
    ).toEqual([
      ['1000', 'REFUND-1', '초과 입금 일부 반환'],
      ['1500', null, '초과 입금 나머지 반환'],
    ]);
  });

  it('증빙은 비공개 경로에 저장하고 API로만 내려준다 · 상한 초과·저장 실패면 파일을 남기지 않는다', async () => {
    const { ds, shop, actor } = await seedShop();
    const assetRoot = await mkdtemp(join(tmpdir(), 'brit-settlement-'));
    try {
      const { deposits, evidenceStorage } = createSettlementServices(
        ds,
        assetRoot,
      );
      const deposit = await deposits.record(
        actor,
        shop.partner.id,
        bankDeposit('1000'),
        'key-files',
        NOW,
      );

      const attached = await deposits.attachFiles(
        actor,
        shop.partner.id,
        deposit.id,
        [uploadFile('이체증.pdf', 'transfer-receipt')],
      );
      const [file] = attached.files;
      expect(file.url).toBe(
        `/admin/partners/${shop.partner.id}/settlement-deposits/${deposit.id}/files/${file.id}`,
      );
      const [{ storage_key: storageKey }]: Array<{ storage_key: string }> =
        await ds.query(
          `SELECT storage_key FROM partner_settlement_deposit_files WHERE id = $1`,
          [file.id],
        );
      expect(storageKey).toMatch(
        new RegExp(`^private/settlements/${deposit.id}/.+\\.pdf$`),
      );

      const opened = await deposits.openFile(
        shop.partner.id,
        deposit.id,
        file.id,
        actor,
      );
      const chunks: Buffer[] = [];
      for await (const chunk of opened.stream as Readable) {
        chunks.push(chunk as Buffer);
      }
      expect(Buffer.concat(chunks).toString()).toBe('transfer-receipt');
      expect(opened).toMatchObject({
        mimeType: 'application/pdf',
        originalName: '이체증.pdf',
      });
      // 다른 업체 경로로는 열 수 없다
      const other = await seedRedeemFixture(ds);
      await expect(
        deposits.openFile(other.partner.id, deposit.id, file.id, actor),
      ).rejects.toMatchObject(codeOf('PARTNER_SETTLEMENT_EVIDENCE_NOT_FOUND'));
      // 연 경우만 열람 감사 로그가 남는다
      const views: Array<{ target_id: string; after_data: unknown }> =
        await ds.query(
          `SELECT target_id, after_data FROM audit_logs WHERE action_type = 'VIEW_PARTNER_SETTLEMENT_EVIDENCE'`,
        );
      expect(views).toEqual([
        {
          target_id: deposit.id,
          after_data: { partnerId: shop.partner.id, fileId: file.id },
        },
      ]);

      const depositDir = join(assetRoot, 'private', 'settlements', deposit.id);
      // 저장 도중 실패 → 먼저 쓴 파일도 지운다
      const save = evidenceStorage.save.bind(evidenceStorage);
      const saveSpy = jest
        .spyOn(evidenceStorage, 'save')
        .mockImplementationOnce(save)
        .mockRejectedValueOnce(new Error('disk full'));
      await expect(
        deposits.attachFiles(actor, shop.partner.id, deposit.id, [
          uploadFile('a.pdf', 'a'),
          uploadFile('b.pdf', 'b'),
        ]),
      ).rejects.toThrow('disk full');
      saveSpy.mockRestore();
      expect(await readdir(depositDir)).toHaveLength(1);

      // 입금당 20개 상한 — 동시에 올려도 넘지 않는다
      const batch = () =>
        deposits.attachFiles(
          actor,
          shop.partner.id,
          deposit.id,
          Array.from({ length: 5 }, (_, index) =>
            uploadFile(`${index}.pdf`, `${index}`),
          ),
        );
      const results = await Promise.allSettled([
        batch(),
        batch(),
        batch(),
        batch(),
      ]);
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(3);
      const [{ count }]: Array<{ count: number }> = await ds.query(
        `SELECT COUNT(*)::int AS count FROM partner_settlement_deposit_files WHERE deposit_id = $1`,
        [deposit.id],
      );
      expect(count).toBe(16);
      expect(await readdir(depositDir)).toHaveLength(16);
    } finally {
      await rm(assetRoot, { recursive: true, force: true });
    }
  });

  it('스케줄러 대상: 미귀속 수수료가 있고 수동 정산이 아닌 업체만', async () => {
    const { ds, shop, actor } = await seedShop();
    const idle = await seedRedeemFixture(ds);
    const manual = await seedRedeemFixture(ds);
    const manualPolicy = await seedFeePolicy(ds, manual);
    await seedAccrualAt(
      ds,
      manual,
      manualPolicy,
      '2026-12-10T03:00:00.000Z',
      '1000',
    );
    const { statements, policies } = createSettlementServices(ds);
    await policies.change(
      actor.userId,
      manual.partner.id,
      {
        cycle: PartnerSettlementCycle.MANUAL,
        cutoffHour: 0,
        paymentDueDays: 3,
        reason: '계약상 수동 정산',
      },
      null,
    );

    const targets = await statements.findScheduledTargetPartnerIds();
    expect(targets).toEqual([shop.partner.id]);
    expect(targets).not.toContain(idle.partner.id);

    // 다 묶이면(D는 아직 기간 전이라 남는다) 그래도 대상 — D까지 수동으로 묶으면 빠진다
    await statements.generateScheduled(shop.partner.id, NOW);
    expect(await statements.findScheduledTargetPartnerIds()).toEqual([
      shop.partner.id,
    ]);
    await statements.createManual(
      actor.userId,
      shop.partner.id,
      NOW,
      null,
      NOW,
    );
    expect(await statements.findScheduledTargetPartnerIds()).toEqual([]);
  });

  it('이관: 정산 값이 하나면 그 값, 갈리면 확인 필요, 정책이 없으면 일 정산', async () => {
    const ds = await resetIntegrationDb();
    const same = await seedRedeemFixture(ds);
    await new Promise((resolve) => setTimeout(resolve, 5));
    const split = await seedRedeemFixture(ds);
    await new Promise((resolve) => setTimeout(resolve, 5));
    const none = await seedRedeemFixture(ds);

    const policyInput = (
      feeTarget: PartnerFeeTarget,
      effectiveFrom: string,
    ) => ({
      feeTarget,
      feeRateBps: 70,
      effectiveFrom,
    });
    await seedDashboardPolicy(
      ds,
      same,
      policyInput(PartnerFeeTarget.CHARGE, '2026-01-01T00:00:00.000Z'),
    );
    await seedDashboardPolicy(
      ds,
      same,
      policyInput(PartnerFeeTarget.REDEEM, '2026-02-01T00:00:00.000Z'),
    );
    await seedDashboardPolicy(
      ds,
      split,
      policyInput(PartnerFeeTarget.CHARGE, '2026-01-01T00:00:00.000Z'),
    );
    const monthly = await seedDashboardPolicy(
      ds,
      split,
      policyInput(PartnerFeeTarget.REDEEM, '2026-03-01T00:00:00.000Z'),
    );

    // 옛 정산 컬럼은 1753720000000에서 지웠다 — 이관 SQL 검증 동안만 트랜잭션 안에서 되살리고 되돌린다
    const runner = ds.createQueryRunner();
    await runner.connect();
    await runner.startTransaction();
    try {
      await runner.query(`
        ALTER TABLE partner_fee_policies
          ADD COLUMN settlement_cycle VARCHAR(20) NOT NULL DEFAULT 'WEEKLY',
          ADD COLUMN settlement_weekday SMALLINT,
          ADD COLUMN payment_due_days SMALLINT NOT NULL DEFAULT 3
      `);
      await runner.query(
        `UPDATE partner_fee_policies SET settlement_cycle = 'MONTHLY' WHERE id = $1`,
        [monthly.id],
      );

      await runner.query(SEED_PARTNER_SETTLEMENT_POLICIES_SQL);
      // 다시 돌려도 업체당 지금 정책은 하나
      await runner.query(SEED_PARTNER_SETTLEMENT_POLICIES_SQL);

      const policyOf = (partnerId: string) =>
        runner.manager
          .getRepository(PartnerSettlementPolicyEntity)
          .findOneByOrFail({ partnerId, isCurrent: true });

      expect(await policyOf(same.partner.id)).toMatchObject({
        cycle: PartnerSettlementCycle.WEEKLY,
        weekday: 1,
        paymentDueDays: 3,
        source: PartnerSettlementPolicySource.MIGRATED,
        requiresReview: false,
      });
      const splitPolicy = await policyOf(split.partner.id);
      expect(splitPolicy).toMatchObject({
        cycle: PartnerSettlementCycle.MONTHLY,
        monthDay: 1,
        source: PartnerSettlementPolicySource.MIGRATED,
        requiresReview: true,
      });
      expect(splitPolicy.reviewNote).toContain('WEEKLY');
      expect(await policyOf(none.partner.id)).toMatchObject({
        cycle: PartnerSettlementCycle.DAILY,
        source: PartnerSettlementPolicySource.DEFAULT,
        requiresReview: false,
      });
      expect(
        await runner.query(
          `SELECT COUNT(*)::int AS count FROM partner_settlement_policies`,
        ),
      ).toEqual([{ count: 3 }]);
    } finally {
      await runner.rollbackTransaction();
      await runner.release();
    }

    // 대시보드 감시에 '확인 필요'로 뜬다
    await ds.getRepository(PartnerSettlementPolicyEntity).save({
      partnerId: split.partner.id,
      cycle: PartnerSettlementCycle.MONTHLY,
      monthDay: 1,
      cutoffHour: 0,
      paymentDueDays: 3,
      source: PartnerSettlementPolicySource.MIGRATED,
      isCurrent: true,
      requiresReview: true,
      reviewNote: '수수료 정책마다 정산 값이 달라요',
    });
    const integrity = await new PartnerDashboardService(ds).getIntegrity(NOW);
    expect(integrity.checks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'SETTLEMENT_POLICY_REVIEW',
          count: 1,
          items: [expect.objectContaining({ partnerId: split.partner.id })],
        }),
      ]),
    );
  });

  it('받을 돈: 정산서 전 · 이번 정산금 · 기존 미납금 · 연체를 나눠 센다', async () => {
    const { ds, shop, actor } = await seedShop();
    const { statements, deposits } = createSettlementServices(ds);
    const s1 = (await statements.generateScheduled(shop.partner.id, NOW))[0]; // 6000
    await deposits.record(
      actor,
      shop.partner.id,
      bankDeposit('2000', {
        allocations: [{ statementId: s1.id, krwAmount: '2000' }],
      }),
      'key-recv',
      NOW,
    );
    // 다음 날 정산서 (D 4000)
    const tomorrow = new Date('2026-12-12T01:00:00.000Z');
    await statements.generateScheduled(shop.partner.id, tomorrow);

    const dashboard = new PartnerDashboardService(ds);
    const beforeDue = await dashboard.getReceivables(tomorrow);
    expect(beforeDue.items).toEqual([
      expect.objectContaining({
        partnerId: shop.partner.id,
        accrued: '10000',
        unbilledAmount: '0',
        currentDue: '4000',
        priorDue: '4000',
        totalDue: '8000',
        overdueAmount: '0',
        earliestDueAt: LATE_DUE_AT,
      }),
    ]);

    // S1 기한(12-14 01:00Z)이 지나면 그 잔액만 연체 (S2는 12-15 01:00Z)
    const afterDue = await dashboard.getReceivables(
      new Date('2026-12-14T02:00:00.000Z'),
    );
    expect(afterDue.total).toMatchObject({
      totalDue: '8000',
      overdueAmount: '4000',
    });
  });
});
