import { FeeRoundingRule } from '../../partners/domain/enums/fee-rounding-rule.enum';
import { summarizePromotionDiscount } from './promotion-discount.util';

describe('summarizePromotionDiscount', () => {
  it('계약 0.60% · 프로모션 0.30%: 할인 = 계약 기준 − 실제', () => {
    const summary = summarizePromotionDiscount([
      {
        grossAmount: '50000',
        totalFeeAmount: '150', // 0.30%
        contractFeeRateBps: 60,
        contractFixedFeeAmount: '0',
        contractRoundingRule: FeeRoundingRule.FLOOR,
      },
    ]);
    expect(summary.discount).toBe(150n); // 300 − 150
    expect(summary.unknownCount).toBe(0);
  });

  it('계약 반올림·고정 수수료를 실제 계산과 같은 방식으로 적용한다', () => {
    const summary = summarizePromotionDiscount([
      {
        grossAmount: '10001',
        totalFeeAmount: '30',
        contractFeeRateBps: 70, // 70.007 → CEIL 71 + 고정 5
        contractFixedFeeAmount: '5',
        contractRoundingRule: FeeRoundingRule.CEIL,
      },
    ]);
    expect(summary.discount).toBe(46n);
  });

  it('그 시각 계약 정책이 없으면 할인에서 빼고 계산 불가로 센다', () => {
    const summary = summarizePromotionDiscount([
      {
        grossAmount: '20000',
        totalFeeAmount: '0',
        contractFeeRateBps: null,
        contractFixedFeeAmount: null,
        contractRoundingRule: null,
      },
    ]);
    expect(summary.discount).toBe(0n);
    expect(summary.unknownCount).toBe(1);
    expect(summary.unknownGrossAmount).toBe(20000n);
  });
});
