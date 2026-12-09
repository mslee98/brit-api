import { FeeRoundingRule } from '../../partners/domain/enums/fee-rounding-rule.enum';
import { calculateTotalFee } from '../../partners/utils/partner-fee.util';

/** 기간 한정 정책으로 발생한 수수료 한 건 + 그 시각 계약 정책 (없으면 contract* null) */
export type LimitedAccrualRow = {
  grossAmount: string;
  totalFeeAmount: string;
  contractFeeRateBps: number | null;
  contractFixedFeeAmount: string | null;
  contractRoundingRule: FeeRoundingRule | null;
};

export type PromotionDiscountSummary = {
  /** Σ(계약 기준 수수료 − 실제 수수료), 계약을 찾은 건만 */
  discount: bigint;
  /** 그 시각 계약 정책이 없어 할인을 셀 수 없는 건 */
  unknownCount: number;
  unknownGrossAmount: bigint;
};

/**
 * 프로모션 할인 = 그 시각 계약 정책으로 다시 계산한 수수료 − 실제 수수료 (D-13, p0-admin-dashboard.md §4.1).
 * 반올림·고정 수수료는 실제 수수료와 같은 `calculateTotalFee`로 계산한다.
 */
export function summarizePromotionDiscount(
  rows: LimitedAccrualRow[],
): PromotionDiscountSummary {
  let discount = 0n;
  let unknownCount = 0;
  let unknownGrossAmount = 0n;

  for (const row of rows) {
    if (
      row.contractFeeRateBps === null ||
      row.contractFixedFeeAmount === null ||
      row.contractRoundingRule === null
    ) {
      unknownCount += 1;
      unknownGrossAmount += BigInt(row.grossAmount);
      continue;
    }
    const contractFee = calculateTotalFee({
      grossAmount: row.grossAmount,
      feeRateBps: row.contractFeeRateBps,
      fixedFeeAmount: row.contractFixedFeeAmount,
      roundingRule: row.contractRoundingRule,
    }).totalFeeAmount;
    discount += BigInt(contractFee) - BigInt(row.totalFeeAmount);
  }

  return { discount, unknownCount, unknownGrossAmount };
}
