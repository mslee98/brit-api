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
  seedTradeRequest,
} from '../setup/member-dashboard-fixtures';

const NOW = new Date('2026-12-09T05:00:00.000Z');
const minutesAgo = (minutes: number) =>
  new Date(NOW.getTime() - minutes * 60 * 1000).toISOString();

describe('D5 회원 대시보드 live (실제 SQL)', () => {
  afterAll(async () => {
    await destroySharedIntegrationDataSource();
  });

  it('지금 매칭·거래소·진행 중 거래와 30분 넘게 멈춘 이체를 센다', async () => {
    const ds = await resetIntegrationDb();
    const buyer = await seedMemberUser(ds);
    const seller = await seedMemberUser(ds);
    const account = await seedMemberBankAccount(ds, seller);
    const created = minutesAgo(120);

    // 거래소: 열린 판매 2건(부분 매칭 포함), 끝난 판매 1건
    const sellOpen = await seedSellOrder(ds, seller, {
      coinAmount: '5000',
      createdAt: created,
    });
    await seedSellOrder(ds, seller, {
      coinAmount: '3000',
      remainingCoinAmount: '1200',
      status: 'PARTIALLY_MATCHED',
      createdAt: created,
    });
    await seedSellOrder(ds, seller, {
      coinAmount: '700',
      remainingCoinAmount: '0',
      status: 'COMPLETED',
      createdAt: created,
    });

    // 매칭 중: 1000 + (800 − 300), 끝난 주문은 빠진다
    const buyMatching = await seedBuyOrder(ds, buyer, {
      coinAmount: '1000',
      createdAt: created,
    });
    await seedBuyOrder(ds, buyer, {
      coinAmount: '800',
      matchedCoinAmount: '300',
      status: 'REQUEST_PENDING',
      createdAt: created,
    });
    const buyDone = await seedBuyOrder(ds, buyer, {
      coinAmount: '400',
      status: 'COMPLETED',
      createdAt: created,
    });
    await seedTradeRequest(ds, {
      buyOrderId: buyMatching,
      sellOrderId: sellOpen,
      buyerUserId: buyer,
      sellerUserId: seller,
      status: 'PENDING_SELLER',
    });
    await seedTradeRequest(ds, {
      buyOrderId: buyDone,
      sellOrderId: sellOpen,
      buyerUserId: buyer,
      sellerUserId: seller,
      status: 'ACCEPTED',
    });

    // 거래마다 구매 주문 하나 (ux_trades_buy_order_id). 끝난 주문이라 매칭 중 합계에 안 들어간다
    const trade = async (
      status: Parameters<typeof seedTrade>[1]['status'],
      coinTransferStartedAt?: string,
    ) =>
      seedTrade(ds, {
        buyOrderId: await seedBuyOrder(ds, buyer, {
          coinAmount: '100',
          status: 'COMPLETED',
          createdAt: created,
        }),
        sellOrderId: sellOpen,
        buyerUserId: buyer,
        sellerUserId: seller,
        sellerBankAccountId: account,
        coinAmount: '100',
        createdAt: created,
        status,
        coinTransferStartedAt,
      });
    await trade('WAITING_BUYER_PAYMENT');
    await trade('WAITING_BUYER_PAYMENT');
    await trade('WAITING_SELLER_CONFIRMATION');
    const stuckOld = await trade('COIN_TRANSFERRING', minutesAgo(45));
    const stuck = await trade('COIN_TRANSFERRING', minutesAgo(31));
    await trade('COIN_TRANSFERRING', minutesAgo(29)); // 아직 30분 안
    await trade('PAYMENT_TIMEOUT');
    const disputed = await trade('DISPUTED');
    await trade('COMPLETED');
    await seedDispute(ds, disputed, { requestedAt: minutesAgo(10) });
    // 배정된 분쟁은 미배정에서 빠진다 (거래당 분쟁 하나 — ux_trade_disputes_trade_id)
    await seedDispute(ds, await trade('COMPLETED'), {
      requestedAt: minutesAgo(90),
      status: 'ASSIGNED',
    });

    const live = await new MemberDashboardService(ds).getLive(NOW);

    expect(live).toEqual({
      asOf: NOW.toISOString(),
      matching: { count: 2, coinAmount: '1500' },
      sellerResponsePending: { count: 1 },
      market: { count: 2, remainingCoinAmount: '6200' },
      tradesInProgress: {
        WAITING_BUYER_PAYMENT: 2,
        WAITING_SELLER_CONFIRMATION: 1,
        COIN_TRANSFERRING: 3,
      },
      stuck: {
        paymentTimeout: 1,
        disputed: 1,
        disputesUnassigned: 1,
        transferOver30m: { count: 2, tradeIds: [stuckOld, stuck] },
      },
    });
  });

  it('아무것도 없으면 0과 빈 목록을 준다', async () => {
    const ds = await resetIntegrationDb();
    const live = await new MemberDashboardService(ds).getLive(NOW);
    expect(live.matching).toEqual({ count: 0, coinAmount: '0' });
    expect(live.stuck.transferOver30m).toEqual({ count: 0, tradeIds: [] });
  });
});
