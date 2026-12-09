import { PartnerRankingSort } from '../domain/enums/partner-ranking-sort.enum';
import type {
  PartnerRankingFiguresDto,
  PartnerRankingItemDto,
} from '../dto/partner-dashboard-ranking-response.dto';
import {
  EXCHANGE_TARGETS,
  type ExchangeTarget,
} from './fee-policy-timeline.util';

/** P4 순위 계산 — 업체 한 줄·합계 행 누적, 비율(bps), 정렬 (p0-admin-dashboard.md §4.5) */

const BPS_SCALE = 10000n;

export type RankingAccumulator = {
  fee: bigint;
  feeGross: bigint;
  promotionDiscount: bigint;
  completedCount: Record<ExchangeTarget, number>;
  completedAmount: Record<ExchangeTarget, bigint>;
  failedCount: number;
  reconciliationCount: number;
  reconciliationAmount: bigint;
};

export function emptyRankingAccumulator(): RankingAccumulator {
  return {
    fee: 0n,
    feeGross: 0n,
    promotionDiscount: 0n,
    completedCount: { CHARGE: 0, REDEEM: 0 },
    completedAmount: { CHARGE: 0n, REDEEM: 0n },
    failedCount: 0,
    reconciliationCount: 0,
    reconciliationAmount: 0n,
  };
}

export function addRankingAccumulator(
  total: RankingAccumulator,
  value: RankingAccumulator,
): void {
  total.fee += value.fee;
  total.feeGross += value.feeGross;
  total.promotionDiscount += value.promotionDiscount;
  for (const type of EXCHANGE_TARGETS) {
    total.completedCount[type] += value.completedCount[type];
    total.completedAmount[type] += value.completedAmount[type];
  }
  total.failedCount += value.failedCount;
  total.reconciliationCount += value.reconciliationCount;
  total.reconciliationAmount += value.reconciliationAmount;
}

export function toRankingFigures(
  value: RankingAccumulator,
): PartnerRankingFiguresDto {
  const completed = value.completedCount.CHARGE + value.completedCount.REDEEM;
  return {
    charge: {
      count: value.completedCount.CHARGE,
      amount: value.completedAmount.CHARGE.toString(),
    },
    redeem: {
      count: value.completedCount.REDEEM,
      amount: value.completedAmount.REDEEM.toString(),
    },
    fee: value.fee.toString(),
    effectiveRateBps: ratioBps(value.fee, value.feeGross),
    promotionDiscount: value.promotionDiscount.toString(),
    failedCount: value.failedCount,
    completionRateBps: ratioBps(
      BigInt(completed),
      BigInt(completed + value.failedCount),
    ),
    reconciliationRequired: {
      count: value.reconciliationCount,
      amount: value.reconciliationAmount.toString(),
    },
  };
}

/** 분자/분모 bps, 분모 0이면 null */
export function ratioBps(
  numerator: bigint,
  denominator: bigint,
): number | null {
  return denominator === 0n
    ? null
    : Number((numerator * BPS_SCALE) / denominator);
}

/** 음수 잔액 / 마이너스 한도. 한도 0이면 null, 잔액이 0 이상이면 0 */
export function creditUsageBps(
  available: bigint,
  creditLimit: bigint,
): number | null {
  if (creditLimit === 0n) {
    return null;
  }
  return available >= 0n ? 0 : ratioBps(-available, creditLimit);
}

export function compareBigintDesc(a: string, b: string): number {
  const left = BigInt(a);
  const right = BigInt(b);
  return left === right ? 0 : left > right ? -1 : 1;
}

/** null은 늘 뒤로 */
function compareNullableNumberDesc(a: number | null, b: number | null): number {
  if (a === b) {
    return 0;
  }
  if (a === null) {
    return 1;
  }
  if (b === null) {
    return -1;
  }
  return b - a;
}

export function compareRanking(
  sort: PartnerRankingSort,
  a: PartnerRankingItemDto,
  b: PartnerRankingItemDto,
): number {
  switch (sort) {
    case PartnerRankingSort.GROSS:
      return compareBigintDesc(
        (BigInt(a.charge.amount) + BigInt(a.redeem.amount)).toString(),
        (BigInt(b.charge.amount) + BigInt(b.redeem.amount)).toString(),
      );
    case PartnerRankingSort.FAILURE_RATE:
      return compareNullableNumberDesc(failureRateBps(a), failureRateBps(b));
    case PartnerRankingSort.DISCOUNT:
      return compareBigintDesc(a.promotionDiscount, b.promotionDiscount);
    case PartnerRankingSort.FEE:
      return compareBigintDesc(a.fee, b.fee);
  }
}

function failureRateBps(item: PartnerRankingItemDto): number | null {
  return item.completionRateBps === null
    ? null
    : Number(BPS_SCALE) - item.completionRateBps;
}
