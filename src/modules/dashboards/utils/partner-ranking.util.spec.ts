import { PartnerStatus } from '../../partners/domain/enums/partner-status.enum';
import { PartnerRankingSort } from '../domain/enums/partner-ranking-sort.enum';
import type { PartnerRankingItemDto } from '../dto/partner-dashboard-ranking-response.dto';
import {
  addRankingAccumulator,
  compareRanking,
  creditUsageBps,
  emptyRankingAccumulator,
  toRankingFigures,
} from './partner-ranking.util';
import { ratioBps } from './ratio.util';

function item(
  overrides: Partial<PartnerRankingItemDto>,
): PartnerRankingItemDto {
  return {
    partnerId: 'p',
    partnerName: 'p',
    partnerStatus: PartnerStatus.ACTIVE,
    rates: { CHARGE: null, REDEEM: null },
    ...toRankingFigures(emptyRankingAccumulator()),
    feeShareBps: null,
    creditUsageBps: null,
    ...overrides,
  };
}

describe('partner-ranking.util', () => {
  it('ratioBps는 분모 0이면 null, 아니면 버림 bps', () => {
    expect(ratioBps(1n, 0n)).toBeNull();
    expect(ratioBps(2n, 3n)).toBe(6666);
  });

  it('creditUsageBps — 한도 0이면 null, 잔액 0 이상이면 0, 음수면 사용 비율', () => {
    expect(creditUsageBps(-100n, 0n)).toBeNull();
    expect(creditUsageBps(500n, 1000n)).toBe(0);
    expect(creditUsageBps(-250n, 1000n)).toBe(2500);
  });

  it('합계 행은 업체 값을 더하고 실효 요율·완료율을 가중으로 다시 계산한다', () => {
    const a = emptyRankingAccumulator();
    a.fee = 60n;
    a.feeGross = 10000n;
    a.completedCount.CHARGE = 1;
    const b = emptyRankingAccumulator();
    b.fee = 140n;
    b.feeGross = 20000n;
    b.completedCount.REDEEM = 1;
    b.failedCount = 2;
    const total = emptyRankingAccumulator();
    addRankingAccumulator(total, a);
    addRankingAccumulator(total, b);

    expect(toRankingFigures(total)).toMatchObject({
      fee: '200',
      effectiveRateBps: 66,
      failedCount: 2,
      completionRateBps: 5000,
    });
  });

  it('FAILURE_RATE 정렬은 실패율 높은 순, 전환이 없는 업체(null)는 맨 뒤', () => {
    const none = item({ partnerName: 'none' });
    const low = item({ partnerName: 'low', completionRateBps: 9000 });
    const high = item({ partnerName: 'high', completionRateBps: 5000 });

    const sorted = [none, low, high].sort((x, y) =>
      compareRanking(PartnerRankingSort.FAILURE_RATE, x, y),
    );
    expect(sorted.map((i) => i.partnerName)).toEqual(['high', 'low', 'none']);
  });

  it('GROSS 정렬은 충전+환전 원금 합으로 비교한다', () => {
    const small = item({ charge: { count: 1, amount: '900' } });
    const big = item({ redeem: { count: 1, amount: '1000' } });
    expect(
      compareRanking(PartnerRankingSort.GROSS, small, big),
    ).toBeGreaterThan(0);
  });
});
