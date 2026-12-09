import { randomUUID } from 'crypto';
import { DataSource } from 'typeorm';

import { FeeRoundingRule } from '../../../src/modules/partners/domain/enums/fee-rounding-rule.enum';
import { FeeSettlementCycle } from '../../../src/modules/partners/domain/enums/fee-settlement-cycle.enum';
import { PartnerExchangeStatus } from '../../../src/modules/partners/domain/enums/partner-exchange-status.enum';
import { PartnerExchangeType } from '../../../src/modules/partners/domain/enums/partner-exchange-type.enum';
import { PartnerFeeAccrualStatus } from '../../../src/modules/partners/domain/enums/partner-fee-accrual-status.enum';
import { PartnerFeeTarget } from '../../../src/modules/partners/domain/enums/partner-fee-target.enum';
import { PartnerExchangeEntity } from '../../../src/modules/partners/infrastructure/entities/partner-exchange.entity';
import { PartnerFeeAccrualEntity } from '../../../src/modules/partners/infrastructure/entities/partner-fee-accrual.entity';
import { PartnerFeePolicyEntity } from '../../../src/modules/partners/infrastructure/entities/partner-fee-policy.entity';
import type { RedeemFixture } from './fixtures';

/** 어드민 대시보드 통합 테스트용 정책·전환·수수료 발생 seed */
export async function seedDashboardPolicy(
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

export async function seedDashboardExchange(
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

export async function seedDashboardAccrual(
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
