import { randomUUID } from 'crypto';
import { DataSource } from 'typeorm';

import { DashboardPeriod } from '../../../src/modules/dashboards/domain/enums/dashboard-period.enum';
import { PartnerDashboardService } from '../../../src/modules/dashboards/partner-dashboard.service';
import { FeeRoundingRule } from '../../../src/modules/partners/domain/enums/fee-rounding-rule.enum';
import { FeeSettlementCycle } from '../../../src/modules/partners/domain/enums/fee-settlement-cycle.enum';
import { PartnerExchangeStatus } from '../../../src/modules/partners/domain/enums/partner-exchange-status.enum';
import { PartnerExchangeType } from '../../../src/modules/partners/domain/enums/partner-exchange-type.enum';
import { PartnerFeeAccrualStatus } from '../../../src/modules/partners/domain/enums/partner-fee-accrual-status.enum';
import { PartnerFeeTarget } from '../../../src/modules/partners/domain/enums/partner-fee-target.enum';
import { PartnerExchangeEntity } from '../../../src/modules/partners/infrastructure/entities/partner-exchange.entity';
import { PartnerFeeAccrualEntity } from '../../../src/modules/partners/infrastructure/entities/partner-fee-accrual.entity';
import { PartnerFeePolicyEntity } from '../../../src/modules/partners/infrastructure/entities/partner-fee-policy.entity';
import { seedRedeemFixture, type RedeemFixture } from '../setup/fixtures';
import {
  destroySharedIntegrationDataSource,
  resetIntegrationDb,
} from '../setup/harness';

/** 2026-12-08 12:00 KST */
const DAY_NOON = new Date('2026-12-08T03:00:00.000Z');
/** 2026-12-07 12:00 KST (직전 하루) */
const PREVIOUS_NOON = new Date('2026-12-07T03:00:00.000Z');
/** 집계 시각: 2026-12-09 KST */
const NOW = new Date('2026-12-09T05:00:00.000Z');

async function seedPolicy(
  ds: DataSource,
  fixture: RedeemFixture,
  input: {
    feeTarget: PartnerFeeTarget;
    feeRateBps: number;
    effectiveFrom: string;
    effectiveTo?: string;
    isActive?: boolean;
  },
): Promise<PartnerFeePolicyEntity> {
  const repository = ds.getRepository(PartnerFeePolicyEntity);
  return repository.save(
    repository.create({
      partnerId: fixture.partner.id,
      feeTarget: input.feeTarget,
      feeRateBps: input.feeRateBps,
      fixedFeeAmount: '0',
      roundingRule: FeeRoundingRule.FLOOR,
      settlementCycle: FeeSettlementCycle.WEEKLY,
      settlementWeekday: 1,
      paymentDueDays: 3,
      effectiveFrom: new Date(input.effectiveFrom),
      effectiveTo: input.effectiveTo ? new Date(input.effectiveTo) : null,
      isActive: input.isActive ?? true,
      createdByUserId: fixture.user.id,
    }),
  );
}

async function seedExchange(
  ds: DataSource,
  fixture: RedeemFixture,
  input: {
    type: PartnerExchangeType;
    amount: string;
    status: PartnerExchangeStatus;
    at: Date;
  },
): Promise<PartnerExchangeEntity> {
  const repository = ds.getRepository(PartnerExchangeEntity);
  const requestedAt = new Date(input.at.getTime() - 4_000);
  return repository.save(
    repository.create({
      exchangeNumber: `D1-${randomUUID().slice(0, 8)}`,
      idempotencyKey: `d1-${randomUUID()}`,
      userPartnerLinkId: fixture.link.id,
      userId: fixture.user.id,
      partnerId: fixture.partner.id,
      partnerAssetId: fixture.asset.id,
      partnerClientId: fixture.client.id,
      exchangeType: input.type,
      amount: input.amount,
      status: input.status,
      partnerTransactionId: null,
      requestedAt,
      completedAt:
        input.status === PartnerExchangeStatus.COMPLETED ? input.at : null,
      failedAt:
        input.status === PartnerExchangeStatus.FAILED_CONFIRMED
          ? input.at
          : null,
    }),
  );
}

async function seedAccrual(
  ds: DataSource,
  exchange: PartnerExchangeEntity,
  policy: PartnerFeePolicyEntity,
  totalFeeAmount: string,
  status = PartnerFeeAccrualStatus.ACCRUED,
): Promise<void> {
  const repository = ds.getRepository(PartnerFeeAccrualEntity);
  await repository.save(
    repository.create({
      partnerId: exchange.partnerId,
      partnerExchangeId: exchange.id,
      feePolicyId: policy.id,
      exchangeType: exchange.exchangeType,
      grossAmount: exchange.amount,
      feeRateBps: policy.feeRateBps,
      fixedFeeAmount: '0',
      percentageFeeAmount: totalFeeAmount,
      totalFeeAmount,
      status,
      accruedAt: exchange.completedAt ?? exchange.requestedAt,
    }),
  );
}

describe('D1 업체 대시보드 summary (실제 SQL)', () => {
  afterAll(async () => {
    await destroySharedIntegrationDataSource();
  });

  it('하루 집계: 실제 수수료·계약 대비 프로모션 할인·VOID·전환·직전 기간', async () => {
    const ds = await resetIntegrationDb();
    const fixture = await seedRedeemFixture(ds);

    const chargeContract = await seedPolicy(ds, fixture, {
      feeTarget: PartnerFeeTarget.CHARGE,
      feeRateBps: 60,
      effectiveFrom: '2026-01-01T00:00:00.000Z',
    });
    const allContract = await seedPolicy(ds, fixture, {
      feeTarget: PartnerFeeTarget.ALL,
      feeRateBps: 70,
      effectiveFrom: '2026-01-01T00:00:00.000Z',
    });
    const chargePromotion = await seedPolicy(ds, fixture, {
      feeTarget: PartnerFeeTarget.CHARGE,
      feeRateBps: 30,
      effectiveFrom: '2026-12-01T00:00:00.000Z',
      effectiveTo: '2026-12-31T14:59:59.000Z',
    });

    // 12-08: 프로모션 충전 50,000 → 150 (계약이면 300)
    const promoCharge = await seedExchange(ds, fixture, {
      type: PartnerExchangeType.CHARGE,
      amount: '50000',
      status: PartnerExchangeStatus.COMPLETED,
      at: DAY_NOON,
    });
    await seedAccrual(ds, promoCharge, chargePromotion, '150');

    // 12-08: 환전 30,000 → '전체' 계약 0.70% = 210
    const redeem = await seedExchange(ds, fixture, {
      type: PartnerExchangeType.REDEEM,
      amount: '30000',
      status: PartnerExchangeStatus.COMPLETED,
      at: DAY_NOON,
    });
    await seedAccrual(ds, redeem, allContract, '210');

    // 12-08: 무효 처리된 충전 20,000 (원금·건수는 전환에 남고 수수료에서는 voided로만)
    const voidedCharge = await seedExchange(ds, fixture, {
      type: PartnerExchangeType.CHARGE,
      amount: '20000',
      status: PartnerExchangeStatus.COMPLETED,
      at: DAY_NOON,
    });
    await seedAccrual(
      ds,
      voidedCharge,
      chargeContract,
      '120',
      PartnerFeeAccrualStatus.VOID,
    );

    // 12-08: 환전 실패 1건 · 지금 결과 확인 대기 충전 1건
    await seedExchange(ds, fixture, {
      type: PartnerExchangeType.REDEEM,
      amount: '5000',
      status: PartnerExchangeStatus.FAILED_CONFIRMED,
      at: DAY_NOON,
    });
    await seedExchange(ds, fixture, {
      type: PartnerExchangeType.CHARGE,
      amount: '10000',
      status: PartnerExchangeStatus.RECONCILIATION_REQUIRED,
      at: DAY_NOON,
    });

    // 12-07 (직전 하루): 계약 충전 40,000 → 240
    const previousCharge = await seedExchange(ds, fixture, {
      type: PartnerExchangeType.CHARGE,
      amount: '40000',
      status: PartnerExchangeStatus.COMPLETED,
      at: PREVIOUS_NOON,
    });
    await seedAccrual(ds, previousCharge, chargeContract, '240');

    const service = new PartnerDashboardService(ds);
    const summary = await service.getSummary(
      {
        period: DashboardPeriod.DAY,
        date: '2026-12-08',
        partnerId: fixture.partner.id,
      },
      NOW,
    );

    expect(summary.range).toMatchObject({
      from: '2026-12-08',
      to: '2026-12-08',
      partial: false,
    });
    expect(summary.fees.accrued).toEqual({ value: '360', previous: '240' });
    expect(summary.fees.byType).toEqual({ CHARGE: '150', REDEEM: '210' });
    expect(summary.fees.promotionDiscount.value).toBe('150');
    expect(summary.fees.contractBasis.value).toBe('510');
    expect(summary.fees.promotionDiscountUnknown).toEqual({
      count: 0,
      grossAmount: '0',
    });
    expect(summary.fees.limitedPolicyShare).toEqual({
      grossAmount: '50000',
      fee: '150',
    });
    expect(summary.fees.voided.value).toBe('120');
    // 360 / 80,000 = 0.45%
    expect(summary.fees.effectiveRateBps).toMatchObject({
      value: 45,
      previous: 60,
      weighted: false,
    });
    expect(summary.fees.avgFeePerExchange.value).toBe('180');

    expect(summary.exchanges.CHARGE.completedCount).toEqual({
      value: 2,
      previous: 1,
    });
    expect(summary.exchanges.CHARGE.completedAmount.value).toBe('70000');
    expect(summary.exchanges.REDEEM.failedCount.value).toBe(1);
    expect(summary.exchanges.CHARGE.reconciliationRequired).toEqual({
      count: 1,
      amount: '10000',
    });
    expect(summary.exchanges.netFlow.value).toBe('40000');
    expect(summary.exchanges.durationMedianSeconds.value).toBe(4);
    expect(summary.users.active).toEqual({ value: 1, previous: 1 });
  });

  it('그 시각 계약 정책이 없는 기간 한정 건은 할인에서 빼고 계산 불가로 센다', async () => {
    const ds = await resetIntegrationDb();
    const fixture = await seedRedeemFixture(ds);

    const promotionOnly = await seedPolicy(ds, fixture, {
      feeTarget: PartnerFeeTarget.CHARGE,
      feeRateBps: 0,
      effectiveFrom: '2026-12-01T00:00:00.000Z',
      effectiveTo: '2026-12-31T14:59:59.000Z',
    });
    const exchange = await seedExchange(ds, fixture, {
      type: PartnerExchangeType.CHARGE,
      amount: '20000',
      status: PartnerExchangeStatus.COMPLETED,
      at: DAY_NOON,
    });
    await seedAccrual(ds, exchange, promotionOnly, '0');

    const summary = await new PartnerDashboardService(ds).getSummary(
      { period: DashboardPeriod.DAY, date: '2026-12-08' },
      NOW,
    );

    expect(summary.fees.promotionDiscount.value).toBe('0');
    expect(summary.fees.promotionDiscountUnknown).toEqual({
      count: 1,
      grossAmount: '20000',
    });
    expect(summary.fees.effectiveRateBps.weighted).toBe(true);
  });
});
