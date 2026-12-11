/**
 * D12 (AD-7 B): 업체 정산 — 정산서 생성·이월·중복 방지, 입금 배분·부분/일괄/초과 입금,
 * 취소·무효·재정산, 송금 중복 방지·멱등, 정산 정책 이관, 받을 돈 집계를 실제 Postgres로 검증한다.
 */
import { DataSource } from 'typeorm';

import { SEED_PARTNER_SETTLEMENT_POLICIES_SQL } from '../../../src/database/migrations/1753710000000-AddPartnerSettlements';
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
  usdtDeposit,
} from '../setup/settlement-int';
import { PartnerFeeTarget } from '../../../src/modules/partners/domain/enums/partner-fee-target.enum';

/** 2026-12-11 10:00 KST — 일 정산이면 12-10 하루(KST)가 마감된 상태 */
const NOW = new Date('2026-12-11T01:00:00.000Z');
const PERIOD_START = '2026-12-09T15:00:00.000Z';
const PERIOD_END = '2026-12-10T15:00:00.000Z';

type Seeded = {
  ds: DataSource;
  shop: RedeemFixture;
  actor: { userId: string; ipAddress: null };
  /** A 이월(12-08) · B·C 당기(12-10) · D 기간 뒤(12-11) */
  exchanges: { a: string; b: string; c: string; d: string };
};

async function seedShop(): Promise<Seeded> {
  const ds = await resetIntegrationDb();
  const shop = await seedRedeemFixture(ds);
  const policy = await seedFeePolicy(ds, shop);
  const a = await seedAccrualAt(
    ds,
    shop,
    policy,
    '2026-12-08T03:00:00.000Z',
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

  it('일 정산: 마감 기간은 당기, 그 전 미귀속은 이월, 기간 뒤는 남긴다 · 재실행은 만들지 않는다', async () => {
    const { ds, shop, exchanges } = await seedShop();
    const { statements } = createSettlementServices(ds);

    const created = await statements.generateScheduled(shop.partner.id, NOW);
    expect(created).toMatchObject({
      periodStart: new Date(PERIOD_START),
      periodEnd: new Date(PERIOD_END),
      currentCount: 2,
      currentAmount: '5000',
      carriedCount: 1,
      carriedAmount: '1000',
      totalAmount: '6000',
      status: PartnerSettlementStatementStatus.ISSUED,
    });
    // 입금 기한 = 기간 끝 + 3일
    expect(created?.dueAt.toISOString()).toBe('2026-12-13T15:00:00.000Z');

    const detail = await statements.getDetail(
      shop.partner.id,
      created!.id,
      NOW,
    );
    expect(
      detail.items.map((item) => [item.partnerExchangeId, item.isCarriedOver]),
    ).toEqual([
      [exchanges.a, true],
      [exchanges.b, false],
      [exchanges.c, false],
    ]);
    expect(detail.events.map((event) => event.action)).toEqual([
      'STATEMENT_CREATED',
    ]);

    // 같은 기간 재실행 — 새로 만들지 않는다
    expect(await statements.generateScheduled(shop.partner.id, NOW)).toBeNull();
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
    expect(results.filter(Boolean)).toHaveLength(1);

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
    const created = await statements.generateScheduled(shop.partner.id, NOW);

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
      .findOneByOrFail({ id: created!.id });
    expect(reloaded.policySnapshot).toMatchObject({
      cycle: PartnerSettlementCycle.DAILY,
      paymentDueDays: 3,
    });
    expect(reloaded.dueAt.toISOString()).toBe('2026-12-13T15:00:00.000Z');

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
    const s1 = (await statements.generateScheduled(shop.partner.id, NOW))!;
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
    const s1 = (await statements.generateScheduled(shop.partner.id, NOW))!;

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
    const s1 = (await statements.generateScheduled(shop.partner.id, NOW))!;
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
    expect(await statements.generateScheduled(shop.partner.id, NOW)).toBeNull();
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
    const zero = await seedAccrualAt(
      ds,
      shop,
      policy,
      '2026-12-10T03:00:00.000Z',
      '0',
    );
    const { statements } = createSettlementServices(ds);

    const statement = (await statements.generateScheduled(
      shop.partner.id,
      NOW,
    ))!;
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
    const s1 = (await statements.generateScheduled(shop.partner.id, NOW))!;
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
    const next = (await statements.generateScheduled(
      shop.partner.id,
      tomorrow,
    ))!;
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
    const s1 = (await statements.generateScheduled(shop.partner.id, NOW))!; // 6000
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
        earliestDueAt: '2026-12-13T15:00:00.000Z',
      }),
    ]);

    // S1 기한(12-13 15:00Z)이 지나면 그 잔액만 연체
    const afterDue = await dashboard.getReceivables(
      new Date('2026-12-14T00:00:00.000Z'),
    );
    expect(afterDue.total).toMatchObject({
      totalDue: '8000',
      overdueAmount: '4000',
    });
  });
});
