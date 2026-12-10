import { DashboardBucket } from '../../../src/modules/dashboards/domain/enums/dashboard-bucket.enum';
import { DashboardPeriod } from '../../../src/modules/dashboards/domain/enums/dashboard-period.enum';
import { PartnerRankingSort } from '../../../src/modules/dashboards/domain/enums/partner-ranking-sort.enum';
import { PartnerDashboardService } from '../../../src/modules/dashboards/partner-dashboard.service';
import { PartnerExchangeStatus } from '../../../src/modules/partners/domain/enums/partner-exchange-status.enum';
import { PartnerExchangeType } from '../../../src/modules/partners/domain/enums/partner-exchange-type.enum';
import { PartnerFeeAccrualStatus } from '../../../src/modules/partners/domain/enums/partner-fee-accrual-status.enum';
import { PartnerFeeTarget } from '../../../src/modules/partners/domain/enums/partner-fee-target.enum';
import {
  seedDashboardAccrual,
  seedDashboardExchange,
  seedDashboardPolicy,
} from '../setup/dashboard-fixtures';
import { seedRedeemFixture } from '../setup/fixtures';
import {
  destroySharedIntegrationDataSource,
  resetIntegrationDb,
} from '../setup/harness';

/** 집계 시각: 2026-12-09 14:00 KST */
const NOW = new Date('2026-12-09T05:00:00.000Z');

describe('D3 업체 대시보드 ranking · receivables · series · limited-policies (실제 SQL)', () => {
  afterAll(async () => {
    await destroySharedIntegrationDataSource();
  });

  it('순위·받을 돈·추이·기간 한정 정책을 같은 원장에서 맞게 센다', async () => {
    const ds = await resetIntegrationDb();
    const shop = await seedRedeemFixture(ds);
    await new Promise((resolve) => setTimeout(resolve, 5)); // fixture 전화번호(ms) 충돌 방지
    const idle = await seedRedeemFixture(ds); // 실적 없는 운영 중 업체

    const contract = await seedDashboardPolicy(ds, shop, {
      feeTarget: PartnerFeeTarget.CHARGE,
      feeRateBps: 60,
      effectiveFrom: '2026-01-01T00:00:00.000Z',
    });
    const all = await seedDashboardPolicy(ds, shop, {
      feeTarget: PartnerFeeTarget.ALL,
      feeRateBps: 70,
      effectiveFrom: '2026-01-01T00:00:00.000Z',
    });
    const promotion = await seedDashboardPolicy(ds, shop, {
      feeTarget: PartnerFeeTarget.CHARGE,
      feeRateBps: 30,
      effectiveFrom: '2026-12-01T00:00:00.000Z',
      effectiveTo: '2026-12-12T15:00:00.000Z',
    });
    await ds.query(
      `INSERT INTO audit_logs (action_type, target_type, target_id, reason)
       VALUES ('CREATE_PARTNER_FEE_POLICY', 'PARTNER_FEE_POLICY', $1, '연말 프로모션')`,
      [promotion.id],
    );
    await ds.query(
      `UPDATE partner_coin_wallets SET available_balance = -2500, credit_limit = 10000 WHERE partner_id = $1`,
      [shop.partner.id],
    );

    // 프로모션 전 (11월, 정산 끝남)
    const before = await seedDashboardExchange(ds, shop, {
      type: PartnerExchangeType.CHARGE,
      amount: '5000',
      status: PartnerExchangeStatus.COMPLETED,
      at: new Date('2026-11-25T03:00:00.000Z'),
    });
    await seedDashboardAccrual(
      ds,
      before,
      contract,
      '30',
      PartnerFeeAccrualStatus.SETTLED,
    );
    // 12-08 KST 충전 — 프로모션 0.30% (계약 0.60%면 60 → 할인 30)
    const charge = await seedDashboardExchange(ds, shop, {
      type: PartnerExchangeType.CHARGE,
      amount: '10000',
      status: PartnerExchangeStatus.COMPLETED,
      at: new Date('2026-12-08T03:00:00.000Z'),
    });
    await seedDashboardAccrual(ds, charge, promotion, '30');
    // 12-09 KST 환전 — '전체' 계약 0.70%
    const redeem = await seedDashboardExchange(ds, shop, {
      type: PartnerExchangeType.REDEEM,
      amount: '20000',
      status: PartnerExchangeStatus.COMPLETED,
      at: new Date('2026-12-09T01:00:00.000Z'),
    });
    await seedDashboardAccrual(ds, redeem, all, '140');
    await seedDashboardExchange(ds, shop, {
      type: PartnerExchangeType.CHARGE,
      amount: '7000',
      status: PartnerExchangeStatus.FAILED_CONFIRMED,
      at: new Date('2026-12-09T02:00:00.000Z'),
    });

    const service = new PartnerDashboardService(ds);

    // P4 순위
    const ranking = await service.getRanking(
      { period: DashboardPeriod.MONTH, date: '2026-12-09' },
      NOW,
    );
    expect(ranking.sort).toBe(PartnerRankingSort.FEE);
    expect(ranking.items.map((i) => i.partnerId)).toEqual([
      shop.partner.id,
      idle.partner.id,
    ]);
    expect(ranking.items[0]).toMatchObject({
      charge: { count: 1, amount: '10000' },
      redeem: { count: 1, amount: '20000' },
      fee: '170',
      effectiveRateBps: 56,
      promotionDiscount: '30',
      failedCount: 1,
      completionRateBps: 6666,
      feeShareBps: 10000,
      creditUsageBps: 2500,
      rates: { CHARGE: { rateBps: 30, limited: true, contractRateBps: 60 } },
    });
    expect(ranking.items[1]).toMatchObject({
      fee: '0',
      feeShareBps: 0,
      effectiveRateBps: null,
      completionRateBps: null,
    });
    expect(ranking.total).toMatchObject({
      fee: '170',
      promotionDiscount: '30',
    });

    // P2 받을 돈
    const receivables = await service.getReceivables(NOW);
    // 정산서가 아직 없으니 미정산은 전부 '정산서 전'
    expect(receivables.total).toEqual({
      accrued: '170',
      count: 2,
      unbilledAmount: '170',
      currentDue: '0',
      priorDue: '0',
      totalDue: '0',
      overdueAmount: '0',
    });
    expect(receivables.items).toEqual([
      expect.objectContaining({
        partnerId: shop.partner.id,
        accrued: '170',
        count: 2,
        oldestAccruedAt: '2026-12-08T03:00:00.000Z',
        settledTotal: '30',
        unbilledAmount: '170',
        unbilledCount: 2,
        // 정산 주기는 업체 정산 정책에서 온다 (AD-7 B). fixture는 정책 행을 만들지 않는다
        settlementCycle: null,
        requiresReview: false,
      }),
    ]);

    // P3 추이 — 빈 날도 0으로 채운다
    const days = await service.getSeries(
      { bucket: DashboardBucket.DAY, from: '2026-12-07', to: '2026-12-09' },
      NOW,
    );
    expect(days.items).toEqual([
      expect.objectContaining({
        key: '2026-12-07',
        feeCharge: '0',
        countCharge: 0,
      }),
      expect.objectContaining({
        key: '2026-12-08',
        feeCharge: '30',
        promotionDiscount: '30',
        grossCharge: '10000',
        countCharge: 1,
      }),
      expect.objectContaining({
        key: '2026-12-09',
        feeRedeem: '140',
        grossRedeem: '20000',
        countRedeem: 1,
        promotionDiscount: '0',
      }),
    ]);
    const months = await service.getSeries(
      { bucket: DashboardBucket.MONTH, from: '2026-11-15', to: '2026-12-09' },
      NOW,
    );
    expect(months.items.map((i) => [i.key, i.feeCharge, i.feeRedeem])).toEqual([
      ['2026-11-01', '30', '0'],
      ['2026-12-01', '30', '140'],
    ]);

    // P7 기간 한정 정책
    const limited = await service.getLimitedPolicies(
      { period: DashboardPeriod.MONTH, date: '2026-12-09' },
      NOW,
    );
    expect(limited.items).toEqual([
      expect.objectContaining({
        policyId: promotion.id,
        partnerId: shop.partner.id,
        target: 'CHARGE',
        rateBps: 30,
        contractRates: { CHARGE: 60 },
        remainingDays: 4,
        reason: '연말 프로모션',
        fee: '30',
        cost: '30',
        unknownCount: 0,
        effect: {
          during: { count: 1, amount: '10000' },
          before: { count: 1, amount: '5000' },
        },
      }),
    ]);
  });
});
