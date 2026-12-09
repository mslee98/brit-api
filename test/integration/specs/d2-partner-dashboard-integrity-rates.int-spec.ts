import { PartnerIntegrityCheckId } from '../../../src/modules/dashboards/domain/enums/partner-integrity-check-id.enum';
import { PartnerDashboardService } from '../../../src/modules/dashboards/partner-dashboard.service';
import { PartnerExchangeStatus } from '../../../src/modules/partners/domain/enums/partner-exchange-status.enum';
import { PartnerExchangeType } from '../../../src/modules/partners/domain/enums/partner-exchange-type.enum';
import { PartnerFeeTarget } from '../../../src/modules/partners/domain/enums/partner-fee-target.enum';
import { PartnerFeeAccrualEntity } from '../../../src/modules/partners/infrastructure/entities/partner-fee-accrual.entity';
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
const YESTERDAY = new Date('2026-12-08T03:00:00.000Z');

describe('D2 업체 대시보드 integrity · rates (실제 SQL)', () => {
  afterAll(async () => {
    await destroySharedIntegrationDataSource();
  });

  it('수수료 누락·계산 불일치·정책 없음·곧 끝남을 찾고 요율표에 계약·끝난 뒤 요율을 보인다', async () => {
    const ds = await resetIntegrationDb();
    const shop = await seedRedeemFixture(ds);
    await new Promise((resolve) => setTimeout(resolve, 5)); // fixture 전화번호(ms) 충돌 방지
    const bare = await seedRedeemFixture(ds); // 정책 없는 업체

    await seedDashboardPolicy(ds, shop, {
      feeTarget: PartnerFeeTarget.CHARGE,
      feeRateBps: 60,
      effectiveFrom: '2026-01-01T00:00:00.000Z',
    });
    await seedDashboardPolicy(ds, shop, {
      feeTarget: PartnerFeeTarget.ALL,
      feeRateBps: 70,
      effectiveFrom: '2026-01-01T00:00:00.000Z',
    });
    const promotion = await seedDashboardPolicy(ds, shop, {
      feeTarget: PartnerFeeTarget.CHARGE,
      feeRateBps: 30,
      effectiveFrom: '2026-12-01T00:00:00.000Z',
      effectiveTo: '2026-12-12T15:00:00.000Z', // 3일 뒤
    });

    // 완료됐는데 수수료 발생 행이 없음
    const missing = await seedDashboardExchange(ds, shop, {
      type: PartnerExchangeType.CHARGE,
      amount: '10000',
      status: PartnerExchangeStatus.COMPLETED,
      at: YESTERDAY,
    });
    // 발생 행의 요율이 연결 정책과 다름 (30이어야 하는데 25)
    const mismatched = await seedDashboardExchange(ds, shop, {
      type: PartnerExchangeType.CHARGE,
      amount: '20000',
      status: PartnerExchangeStatus.COMPLETED,
      at: YESTERDAY,
    });
    await seedDashboardAccrual(ds, mismatched, promotion, '60');
    await ds
      .getRepository(PartnerFeeAccrualEntity)
      .update({ partnerExchangeId: mismatched.id }, { feeRateBps: 25 });

    const service = new PartnerDashboardService(ds);
    const integrity = await service.getIntegrity(NOW);
    const byId = new Map(integrity.checks.map((check) => [check.id, check]));

    expect(byId.get(PartnerIntegrityCheckId.FEE_MISSING)).toMatchObject({
      level: 'CRITICAL',
      count: 1,
      items: [{ partnerId: shop.partner.id, refIds: [missing.id] }],
    });
    expect(byId.get(PartnerIntegrityCheckId.CALC_MISMATCH)?.count).toBe(1);
    expect(byId.get(PartnerIntegrityCheckId.NO_POLICY_NOW)?.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          partnerId: bare.partner.id,
          target: 'CHARGE',
        }),
        expect.objectContaining({
          partnerId: bare.partner.id,
          target: 'REDEEM',
        }),
      ]),
    );
    expect(byId.get(PartnerIntegrityCheckId.LIMITED_ENDING_SOON)).toMatchObject(
      {
        level: 'INFO',
        items: [{ partnerId: shop.partner.id, refIds: [promotion.id] }],
      },
    );
    expect(byId.has(PartnerIntegrityCheckId.NO_POLICY_SOON)).toBe(false); // 끝나면 계약 0.60%로 돌아감
    // 위험이 먼저 온다
    expect(integrity.checks.at(-1)?.level).toBe('INFO');

    const rates = await service.getRates(NOW);
    const shopRates = rates.items.find((i) => i.partnerId === shop.partner.id);
    expect(shopRates?.CHARGE).toMatchObject({
      policyId: promotion.id,
      rateBps: 30,
      limited: true,
      contractRateBps: 60,
      afterRateBps: 60,
    });
    expect(shopRates?.REDEEM).toMatchObject({
      rateBps: 70,
      limited: false,
      contractRateBps: 70,
      afterRateBps: null,
    });
    expect(
      rates.items.find((i) => i.partnerId === bare.partner.id),
    ).toMatchObject({ CHARGE: null, REDEEM: null });
  });
});
