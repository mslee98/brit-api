import { DashboardPeriod } from '../../../src/modules/dashboards/domain/enums/dashboard-period.enum';
import { MemberDashboardService } from '../../../src/modules/dashboards/member-dashboard.service';
import {
  destroySharedIntegrationDataSource,
  resetIntegrationDb,
} from '../setup/harness';
import {
  seedBuyOrder,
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

describe('D6 회원 대시보드 health (실제 SQL)', () => {
  afterAll(async () => {
    await destroySharedIntegrationDataSource();
  });

  it('문제 신호를 기준값과 함께 판정하고 퍼널·단계별 시간을 준다', async () => {
    const ds = await resetIntegrationDb();
    const buyer = await seedMemberUser(ds);
    const seller = await seedMemberUser(ds);
    const account = await seedMemberBankAccount(ds, seller);
    // 수요 2000 / 공급 800 = 2.5배 → 주의
    const sell = await seedSellOrder(ds, seller, {
      coinAmount: '800',
      createdAt: THIS_WEEK,
    });

    // 이번 주 구매 주문 코호트: 거래까지 간 것 · 요청만 거절된 것 · 아무것도 없는 것
    const bTraded = await seedBuyOrder(ds, buyer, {
      coinAmount: '1000',
      createdAt: THIS_WEEK,
      status: 'COMPLETED',
    });
    const bRejected = await seedBuyOrder(ds, buyer, {
      coinAmount: '600',
      createdAt: THIS_WEEK,
    });
    await seedBuyOrder(ds, buyer, { coinAmount: '400', createdAt: THIS_WEEK });
    const bLastWeek = await seedBuyOrder(ds, buyer, {
      coinAmount: '500',
      createdAt: LAST_WEEK,
      status: 'COMPLETED',
    });
    const bStuck = await seedBuyOrder(ds, buyer, {
      coinAmount: '300',
      createdAt: LAST_WEEK,
      status: 'COMPLETED',
    });

    // 매칭 시도: 성공 3 · 실패 1 (추천 2는 빠짐) → 75%
    for (const result of [
      'MATCHED',
      'MATCHED',
      'MATCHED',
      'NO_MATCH',
      'SUGGESTED',
      'SUGGESTED',
    ] as const) {
      await seedMatchingAttempt(ds, bTraded, result, THIS_WEEK);
    }

    // 판매자 결말: 수락 1 · 거절 1 · 만료 1 → 33% (위험)
    const request = {
      sellOrderId: sell,
      buyerUserId: buyer,
      sellerUserId: seller,
      decidedAt: THIS_WEEK,
    };
    await seedTradeRequest(ds, {
      ...request,
      buyOrderId: bTraded,
      status: 'ACCEPTED',
    });
    await seedTradeRequest(ds, {
      ...request,
      buyOrderId: bRejected,
      status: 'REJECTED',
    });
    await seedTradeRequest(ds, {
      ...request,
      buyOrderId: bLastWeek,
      status: 'EXPIRED',
    });

    const tradeBase = {
      sellOrderId: sell,
      buyerUserId: buyer,
      sellerUserId: seller,
      sellerBankAccountId: account,
    };
    // 이번 주 완료: 생성 → 입금 알림 600초 → 확인 300초 → 완료 100초 (총 1000초)
    await seedTrade(ds, {
      ...tradeBase,
      buyOrderId: bTraded,
      coinAmount: '1000',
      createdAt: THIS_WEEK,
      reportedAt: plusSeconds(THIS_WEEK, 600),
      confirmedAt: plusSeconds(THIS_WEEK, 900),
      status: 'COMPLETED',
      endedAt: plusSeconds(THIS_WEEK, 1000),
    });
    // 지난주 완료 600초 → 이번 주 1000초는 1.5배 초과
    await seedTrade(ds, {
      ...tradeBase,
      buyOrderId: bLastWeek,
      coinAmount: '500',
      createdAt: LAST_WEEK,
      status: 'COMPLETED',
      endedAt: plusSeconds(LAST_WEEK, 600),
    });
    // 지금 40분째 이체 중
    await seedTrade(ds, {
      ...tradeBase,
      buyOrderId: bStuck,
      coinAmount: '300',
      createdAt: LAST_WEEK,
      status: 'COIN_TRANSFERRING',
      coinTransferStartedAt: new Date(
        NOW.getTime() - 40 * 60 * 1000,
      ).toISOString(),
    });

    const health = await new MemberDashboardService(ds).getHealth(
      { period: DashboardPeriod.WEEK, date: '2026-12-09' },
      NOW,
    );

    const byId = Object.fromEntries(
      health.signals.map((s) => [
        s.id,
        [s.value, s.previous, s.level, s.numerator, s.denominator],
      ]),
    );
    // 직전 주에 분모가 0인 신호는 previous null (0과 구분), 지금 값(TRANSFER_STUCK)도 null
    expect(byId).toEqual({
      MATCH_SUCCESS_RATE: [7500, null, 'OK', '3', '4'],
      DEMAND_SUPPLY_RATIO: [25000, null, 'WARNING', '2000', '800'],
      SELLER_ACCEPT_RATE: [3333, null, 'CRITICAL', '1', '3'],
      PAYMENT_TIMEOUT_RATE: [0, 0, 'OK', '0', '1'],
      DISPUTE_RATE: [0, 0, 'OK', '0', '1'],
      TRADE_DURATION_MEDIAN: [1000, 600, 'WARNING', null, null],
      TRANSFER_STUCK: [1, null, 'CRITICAL', '1', null],
    });
    // 기준값을 응답에 함께 준다
    expect(health.signals[0].threshold).toEqual({
      warning: { min: 7000, max: null, maxRatioToPreviousBps: null },
      critical: { min: 5000, max: null, maxRatioToPreviousBps: null },
    });
    expect(health.funnel).toEqual({
      buyOrders: 3,
      matched: 2,
      tradeCreated: 1,
      paymentReported: 1,
      completed: 1,
    });
    expect(health.stageMedians).toEqual({
      createdToReported: { value: 600, previous: null },
      reportedToConfirmed: { value: 300, previous: null },
      confirmedToCompleted: { value: 100, previous: null },
    });
    expect(health.matchAttempts).toEqual({ value: 4, previous: 0 });
  });
});
