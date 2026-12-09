import { DashboardPeriod } from '../../../src/modules/dashboards/domain/enums/dashboard-period.enum';
import { MemberDashboardService } from '../../../src/modules/dashboards/member-dashboard.service';
import {
  destroySharedIntegrationDataSource,
  resetIntegrationDb,
} from '../setup/harness';
import {
  seedBuyOrder,
  seedDispute,
  seedMatchingAttempt,
  seedMemberBankAccount,
  seedMemberUser,
  seedSellOrder,
  seedTrade,
  seedTradeRequest,
} from '../setup/member-dashboard-fixtures';

/** 집계 시각: 2026-12-09 14:00 KST. 이번 주 = 12-07(월)~12-13 KST */
const NOW = new Date('2026-12-09T05:00:00.000Z');
const THIS_WEEK = '2026-12-08T03:00:00.000Z';
const LAST_WEEK = '2026-12-02T03:00:00.000Z';
const plusSeconds = (iso: string, seconds: number) =>
  new Date(new Date(iso).getTime() + seconds * 1000).toISOString();

describe('D7 회원 대시보드 breakdowns (실제 SQL)', () => {
  afterAll(async () => {
    await destroySharedIntegrationDataSource();
  });

  it('취소·분쟁·매칭 실패·거절 사유와 요청 결말·거래 경로를 건수 순으로 나눈다', async () => {
    const ds = await resetIntegrationDb();
    const buyerA = await seedMemberUser(ds);
    const buyerC = await seedMemberUser(ds);
    const seller = await seedMemberUser(ds);
    const account = await seedMemberBankAccount(ds, seller);
    const sell = await seedSellOrder(ds, seller, {
      coinAmount: '9000',
      createdAt: LAST_WEEK,
    });
    const buyOrder = (buyer: string) =>
      seedBuyOrder(ds, buyer, {
        coinAmount: '100',
        createdAt: LAST_WEEK,
        status: 'COMPLETED',
      });
    const trade = async (
      buyer: string,
      input: Partial<Parameters<typeof seedTrade>[1]> &
        Pick<Parameters<typeof seedTrade>[1], 'status'>,
    ) =>
      seedTrade(ds, {
        buyOrderId: await buyOrder(buyer),
        sellOrderId: sell,
        buyerUserId: buyer,
        sellerUserId: seller,
        sellerBankAccountId: account,
        coinAmount: '100',
        createdAt: LAST_WEEK,
        ...input,
      });
    const request = async (
      input: Omit<
        Parameters<typeof seedTradeRequest>[1],
        'buyOrderId' | 'sellOrderId' | 'buyerUserId' | 'sellerUserId'
      >,
    ) =>
      seedTradeRequest(ds, {
        buyOrderId: await buyOrder(buyerA),
        sellOrderId: sell,
        buyerUserId: buyerA,
        sellerUserId: seller,
        createdAt: THIS_WEEK,
        ...input,
      });

    // 거래 취소 사유: 같은 사유 2건(금액 합) · 사유 없음 → UNKNOWN
    for (const [reason, coin] of [
      ['BUYER_PAYMENT_TIMEOUT', '100'],
      ['BUYER_PAYMENT_TIMEOUT', '200'],
      [undefined, '50'],
    ] as const) {
      await trade(buyerA, {
        status: 'CANCELLED',
        endedAt: THIS_WEEK,
        cancellationReason: reason,
        coinAmount: coin,
      });
    }

    // 분쟁: 판매자는 3건, 구매자 A는 2건 → 반복 분쟁 회원 2명
    await seedDispute(ds, await trade(buyerA, { status: 'DISPUTED' }), {
      requestedAt: THIS_WEEK,
      assignedAt: plusSeconds(THIS_WEEK, 600),
      resolvedAt: plusSeconds(THIS_WEEK, 3600),
      status: 'RESOLVED',
    });
    await seedDispute(ds, await trade(buyerA, { status: 'DISPUTED' }), {
      requestedAt: THIS_WEEK,
    });
    await seedDispute(ds, await trade(buyerC, { status: 'DISPUTED' }), {
      requestedAt: THIS_WEEK,
      assignedAt: plusSeconds(THIS_WEEK, 1200),
      reasonCode: 'WRONG_AMOUNT',
      status: 'ASSIGNED',
    });
    // 지난주 해결 1건 (30분)
    await seedDispute(ds, await trade(buyerC, { status: 'DISPUTED' }), {
      requestedAt: LAST_WEEK,
      resolvedAt: plusSeconds(LAST_WEEK, 1800),
      status: 'RESOLVED',
    });

    // 매칭 실패 사유 (성공은 빠짐)
    const attemptOrder = await buyOrder(buyerA);
    for (const [result, reason] of [
      ['NO_MATCH', 'NO_SELLER'],
      ['NO_MATCH', 'NO_SELLER'],
      ['NO_MATCH', 'AMOUNT_TOO_SMALL'],
      ['MATCHED', null],
    ] as const) {
      await seedMatchingAttempt(ds, attemptOrder, result, THIS_WEEK, reason);
    }

    // 거래 요청: 수락 2(거래소·매칭) · 거절 2(사유 1, 없음 1) · 대기 1
    const viaMarket = await request({
      status: 'ACCEPTED',
      decidedAt: THIS_WEEK,
      origin: 'MARKET',
    });
    const viaMatching = await request({
      status: 'ACCEPTED',
      decidedAt: THIS_WEEK,
    });
    await request({
      status: 'REJECTED',
      decidedAt: THIS_WEEK,
      rejectionReasonCode: 'NOT_AVAILABLE_NOW',
    });
    await request({ status: 'REJECTED', decidedAt: THIS_WEEK });
    await request({ status: 'PENDING_SELLER' });

    // 완료 거래 경로: 거래소 · 매칭 · 요청 없음(LEGACY)
    for (const tradeRequestId of [viaMarket, viaMatching, undefined]) {
      await trade(buyerA, {
        status: 'COMPLETED',
        endedAt: THIS_WEEK,
        tradeRequestId,
      });
    }

    const result = await new MemberDashboardService(ds).getBreakdowns(
      { period: DashboardPeriod.WEEK, date: '2026-12-09' },
      NOW,
    );

    expect(result.tradeCancellationReasons).toEqual([
      { key: 'BUYER_PAYMENT_TIMEOUT', count: 2, coinAmount: '300' },
      { key: 'UNKNOWN', count: 1, coinAmount: '50' },
    ]);
    expect(result.disputeReasons).toEqual([
      { key: 'PAYMENT_NOT_RECEIVED', count: 2, coinAmount: '200' },
      { key: 'WRONG_AMOUNT', count: 1, coinAmount: '100' },
    ]);
    expect(result.disputeResolutions).toEqual([
      { key: 'FORCE_COMPLETE', count: 1, coinAmount: '100' },
    ]);
    expect(result.matchFailureReasons).toEqual([
      { key: 'NO_SELLER', count: 2 },
      { key: 'AMOUNT_TOO_SMALL', count: 1 },
    ]);
    expect(result.sellerRejectionReasons).toEqual([
      { key: 'NOT_AVAILABLE_NOW', count: 1 },
      { key: 'UNKNOWN', count: 1 },
    ]);
    expect(result.tradeRequestOutcomes).toEqual([
      { key: 'ACCEPTED', count: 2, coinAmount: '200' },
      { key: 'REJECTED', count: 2, coinAmount: '200' },
      { key: 'PENDING_SELLER', count: 1, coinAmount: '100' },
    ]);
    expect(result.tradeOrigins).toEqual([
      { key: 'LEGACY', count: 1, coinAmount: '100' },
      { key: 'MARKET', count: 1, coinAmount: '100' },
      { key: 'MATCHING', count: 1, coinAmount: '100' },
    ]);
    expect(result.disputeHandling).toEqual({
      resolveMedianSeconds: { value: 3600, previous: 1800 },
      unassignedMedianSeconds: { value: 900, previous: null },
    });
    expect(result.repeatDisputeMembers).toEqual({ value: 2, previous: 0 });
  });
});
