/** 비율은 bps 정수로 준다 (p0-admin-dashboard.md §2.4) */
export const BPS_SCALE = 10000n;

/** 분자/분모 bps, 분모 0이면 null */
export function ratioBps(
  numerator: bigint,
  denominator: bigint,
): number | null {
  return denominator === 0n
    ? null
    : Number((numerator * BPS_SCALE) / denominator);
}
