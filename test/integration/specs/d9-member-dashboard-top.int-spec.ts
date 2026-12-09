import { DashboardPeriod } from '../../../src/modules/dashboards/domain/enums/dashboard-period.enum';
import { MemberTopRank } from '../../../src/modules/dashboards/domain/enums/member-top-rank.enum';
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
} from '../setup/member-dashboard-fixtures';

/** 집계 시각: 2026-12-09 14:00 KST. 이번 주 = 12-07(월)~12-13 KST */
const NOW = new Date('2026-12-09T05:00:00.000Z');
const THIS_WEEK = '2026-12-08T03:00:00.000Z';
const LAST_WEEK = '2026-12-02T03:00:00.000Z';
const WEEK = { period: DashboardPeriod.WEEK, date: '2026-12-09' };

describe('D9 회원 대시보드 top (실제 SQL)', () => {
  afterAll(async () => {
    await destroySharedIntegrationDataSource();
  });

  it('기준별 상위 회원을 금액·건수 순으로 주고 기간 내 첫 거래 회원을 센다', async () => {
    const ds = await resetIntegrationDb();
    const buyerA = await seedMemberUser(ds, { name: '홍길동' });
    const buyerB = await seedMemberUser(ds);
    const buyerC = await seedMemberUser(ds);
    const seller1 = await seedMemberUser(ds);
    const seller2 = await seedMemberUser(ds);
    const accounts = {
      [seller1]: await seedMemberBankAccount(ds, seller1),
      [seller2]: await seedMemberBankAccount(ds, seller2),
    };
    const sellOrders = {
      [seller1]: await seedSellOrder(ds, seller1, {
        coinAmount: '9000',
        createdAt: LAST_WEEK,
      }),
      [seller2]: await seedSellOrder(ds, seller2, {
        coinAmount: '9000',
        createdAt: LAST_WEEK,
      }),
    };
    const trade = async (
      buyer: string,
      seller: string,
      coinAmount: string,
      at: string,
      status: 'COMPLETED' | 'CANCELLED' = 'COMPLETED',
    ) =>
      seedTrade(ds, {
        buyOrderId: await seedBuyOrder(ds, buyer, {
          coinAmount,
          createdAt: at,
          status: 'COMPLETED',
        }),
        sellOrderId: sellOrders[seller],
        buyerUserId: buyer,
        sellerUserId: seller,
        sellerBankAccountId: accounts[seller],
        coinAmount,
        createdAt: at,
        status,
        endedAt: at,
      });

    // 지난주: A·판매자1은 이미 거래한 회원
    await trade(buyerA, seller1, '100', LAST_WEEK);
    // 이번 주 구매: C 1000(2건) · A 1000(1건) · B 900(2건) — 900 < 1000을 숫자로 비교해야 한다
    const tradeA = await trade(buyerA, seller1, '1000', THIS_WEEK);
    const tradeB = await trade(buyerB, seller2, '400', THIS_WEEK);
    await trade(buyerB, seller2, '500', THIS_WEEK);
    await trade(buyerC, seller1, '600', THIS_WEEK);
    await trade(buyerC, seller2, '400', THIS_WEEK);
    await trade(buyerA, seller2, '50', THIS_WEEK, 'CANCELLED');
    await seedDispute(ds, tradeA, { requestedAt: THIS_WEEK });
    await seedDispute(ds, tradeB, { requestedAt: THIS_WEEK });

    const service = new MemberDashboardService(ds);
    const top = (rank: MemberTopRank, limit?: number) =>
      service.getTop({ ...WEEK, rank, limit }, NOW);

    const buy = await top(MemberTopRank.BUY);
    expect(buy.rank).toBe('BUY');
    expect(
      buy.items.map((i) => [
        i.userId,
        i.count,
        i.coinAmount,
        i.firstTradeInRange,
      ]),
    ).toEqual([
      [buyerC, 2, '1000', true],
      [buyerA, 1, '1000', false],
      [buyerB, 2, '900', true],
    ]);
    expect(buy.items[1]).toMatchObject({ name: '홍길동' });
    expect(buy.items[0].name).toBeNull();
    // 첫 완료 거래가 이번 주인 회원: B · C · 판매자2
    expect(buy.newTraders).toBe(3);

    expect(
      (await top(MemberTopRank.BUY, 2)).items.map((i) => i.userId),
    ).toEqual([buyerC, buyerA]);

    const sell = await top(MemberTopRank.SELL);
    expect(sell.items.map((i) => [i.userId, i.count, i.coinAmount])).toEqual([
      [seller1, 2, '1600'],
      [seller2, 3, '1300'],
    ]);

    // 분쟁: 건수 같으면 금액 큰 쪽(A·판매자1 1000) 먼저
    const dispute = await top(MemberTopRank.DISPUTE);
    expect(dispute.items).toHaveLength(4);
    expect(new Set(dispute.items.slice(0, 2).map((i) => i.userId))).toEqual(
      new Set([buyerA, seller1]),
    );
    expect(dispute.items.slice(2).map((i) => i.coinAmount)).toEqual([
      '400',
      '400',
    ]);

    const cancel = await top(MemberTopRank.CANCEL);
    expect(new Set(cancel.items.map((i) => i.userId))).toEqual(
      new Set([buyerA, seller2]),
    );
  });
});
