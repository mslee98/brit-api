import { DashboardPeriod } from '../../../src/modules/dashboards/domain/enums/dashboard-period.enum';
import { MemberDashboardService } from '../../../src/modules/dashboards/member-dashboard.service';
import {
  destroySharedIntegrationDataSource,
  resetIntegrationDb,
} from '../setup/harness';
import {
  seedBuyOrder,
  seedDispute,
  seedMemberBankAccount,
  seedMemberUser,
  seedSellOrder,
  seedTrade,
  seedTradeEvent,
} from '../setup/member-dashboard-fixtures';

/** 집계 시각: 2026-12-09 14:00 KST. 이번 주 = 12-07(월)~12-13 KST, 직전 = 11-30~12-06 */
const NOW = new Date('2026-12-09T05:00:00.000Z');
const THIS_WEEK = '2026-12-08T03:00:00.000Z';
const TODAY = '2026-12-09T01:00:00.000Z';
const LAST_WEEK = '2026-12-02T03:00:00.000Z';

describe('D4 회원 대시보드 summary (실제 SQL)', () => {
  afterAll(async () => {
    await destroySharedIntegrationDataSource();
  });

  it('거래·주문·분쟁·회원 흐름을 KST 주 경계로 세고 직전 주와 나란히 준다', async () => {
    const ds = await resetIntegrationDb();
    const buyer = await seedMemberUser(ds, {
      submittedAt: THIS_WEEK,
      approvedAt: THIS_WEEK,
    });
    const seller = await seedMemberUser(ds, { submittedAt: LAST_WEEK });
    const other = await seedMemberUser(ds);

    const account = await seedMemberBankAccount(ds, seller, {
      requestedAt: LAST_WEEK,
    });
    await seedMemberBankAccount(ds, seller, {
      requestedAt: THIS_WEEK,
      replacesBankAccountId: account,
    });

    const sellOrder = await seedSellOrder(ds, seller, {
      coinAmount: '5000',
      createdAt: THIS_WEEK,
    });
    const buyNow = await seedBuyOrder(ds, buyer, {
      coinAmount: '1000',
      createdAt: THIS_WEEK,
      status: 'COMPLETED',
    });
    const buyExpired = await seedBuyOrder(ds, other, {
      coinAmount: '300',
      createdAt: THIS_WEEK,
      status: 'EXPIRED',
      endedAt: TODAY,
    });
    const buyLastWeek = await seedBuyOrder(ds, buyer, {
      coinAmount: '500',
      createdAt: LAST_WEEK,
      status: 'CANCELLED',
      endedAt: LAST_WEEK,
    });

    const base = {
      sellOrderId: sellOrder,
      sellerUserId: seller,
      sellerBankAccountId: account,
    };
    const completed = await seedTrade(ds, {
      ...base,
      buyOrderId: buyNow,
      buyerUserId: buyer,
      coinAmount: '1000',
      createdAt: THIS_WEEK,
      status: 'COMPLETED',
      endedAt: THIS_WEEK,
    });
    const cancelled = await seedTrade(ds, {
      ...base,
      buyOrderId: buyExpired,
      buyerUserId: other,
      coinAmount: '300',
      createdAt: TODAY,
      status: 'CANCELLED',
      endedAt: TODAY,
    });
    await seedTrade(ds, {
      ...base,
      buyOrderId: buyLastWeek,
      buyerUserId: buyer,
      coinAmount: '500',
      createdAt: LAST_WEEK,
      status: 'COMPLETED',
      endedAt: LAST_WEEK,
    });
    // 같은 거래에 기한 초과 이벤트가 두 번 → 1건
    await seedTradeEvent(ds, cancelled, 'BUYER_PAYMENT_TIMED_OUT', TODAY);
    await seedTradeEvent(ds, cancelled, 'BUYER_PAYMENT_TIMED_OUT', TODAY);
    await seedDispute(ds, completed, {
      requestedAt: THIS_WEEK,
      resolvedAt: TODAY,
    });

    const service = new MemberDashboardService(ds);
    const summary = await service.getSummary(
      { period: DashboardPeriod.WEEK, date: '2026-12-09' },
      NOW,
    );

    expect(summary.range).toMatchObject({
      from: '2026-12-07',
      to: '2026-12-13',
      partial: true,
    });
    expect(summary.trades).toMatchObject({
      completed: {
        count: { value: 1, previous: 1 },
        coinAmount: { value: '1000', previous: '500' },
        paymentAmount: { value: '1000', previous: '500' },
      },
      created: { count: { value: 2, previous: 1 } },
      cancelled: { count: { value: 1, previous: 0 } },
      paymentTimedOut: { count: { value: 1, previous: 0 } },
      sellerConfirmTimedOut: { count: { value: 0, previous: 0 } },
      traders: { value: 2, previous: 2 },
      buyers: { value: 1, previous: 1 },
      sellers: { value: 1, previous: 1 },
    });
    expect(summary.orders).toMatchObject({
      buyCreated: {
        count: { value: 2, previous: 1 },
        coinAmount: { value: '1300', previous: '500' },
      },
      sellListed: {
        count: { value: 1, previous: 0 },
        coinAmount: { value: '5000', previous: '0' },
      },
      buyExpired: { count: { value: 1, previous: 0 } },
      buyCancelled: { count: { value: 0, previous: 1 } },
    });
    expect(summary.disputes).toEqual({
      opened: { value: 1, previous: 0 },
      resolved: { value: 1, previous: 0 },
      rateBps: { value: 5000, previous: 0 },
    });
    expect(summary.members).toEqual({
      submitted: { value: 1, previous: 1 },
      approved: { value: 1, previous: 0 },
      rejected: { value: 0, previous: 0 },
      suspended: { value: 0, previous: 0 },
      bankChangeRequested: { value: 1, previous: 0 },
    });

    const all = await service.getSummary({ period: DashboardPeriod.ALL }, NOW);
    expect(all.previousRange).toBeNull();
    expect(all.trades.completed.count).toEqual({ value: 2, previous: null });
  });
});
