import { DashboardBucket } from '../../../src/modules/dashboards/domain/enums/dashboard-bucket.enum';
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

/** 집계 시각: 2026-12-09 14:00 KST */
const NOW = new Date('2026-12-09T05:00:00.000Z');
/** 12-07 23:59 KST · 12-08 00:00 KST — 자정 경계 */
const DEC7_LAST_MINUTE = '2026-12-07T14:59:00.000Z';
const DEC8_MIDNIGHT = '2026-12-07T15:00:00.000Z';
const DEC9 = '2026-12-09T01:00:00.000Z';

describe('D8 회원 대시보드 series (실제 SQL)', () => {
  afterAll(async () => {
    await destroySharedIntegrationDataSource();
  });

  it('지표마다 자기 시각으로 KST 버킷을 나누고 빈 날은 0으로 채운다', async () => {
    const ds = await resetIntegrationDb();
    const buyer = await seedMemberUser(ds);
    const seller = await seedMemberUser(ds);
    const account = await seedMemberBankAccount(ds, seller);
    const sell = await seedSellOrder(ds, seller, {
      coinAmount: '9000',
      createdAt: DEC7_LAST_MINUTE,
    });
    const trade = async (
      input: Pick<
        Parameters<typeof seedTrade>[1],
        'status' | 'createdAt' | 'endedAt' | 'coinAmount'
      >,
    ) =>
      seedTrade(ds, {
        buyOrderId: await seedBuyOrder(ds, buyer, {
          coinAmount: input.coinAmount,
          createdAt: input.createdAt,
          status: 'COMPLETED',
        }),
        sellOrderId: sell,
        buyerUserId: buyer,
        sellerUserId: seller,
        sellerBankAccountId: account,
        ...input,
      });

    // 12-07 23:59 생성 → 12-08 00:00 완료: 생성은 12-07, 완료는 12-08
    await trade({
      status: 'COMPLETED',
      createdAt: DEC7_LAST_MINUTE,
      endedAt: DEC8_MIDNIGHT,
      coinAmount: '1000',
    });
    await trade({
      status: 'COMPLETED',
      createdAt: DEC8_MIDNIGHT,
      endedAt: DEC8_MIDNIGHT,
      coinAmount: '500',
    });
    const cancelled = await trade({
      status: 'CANCELLED',
      createdAt: DEC9,
      endedAt: DEC9,
      coinAmount: '300',
    });
    await seedDispute(ds, cancelled, { requestedAt: DEC9 });

    const service = new MemberDashboardService(ds);
    const days = await service.getSeries(
      { bucket: DashboardBucket.DAY, from: '2026-12-06', to: '2026-12-09' },
      NOW,
    );

    expect(days).toMatchObject({
      bucket: 'DAY',
      from: '2026-12-06',
      to: '2026-12-09',
      timezone: 'Asia/Seoul',
    });
    expect(days.items).toEqual([
      {
        key: '2026-12-06',
        completedCount: 0,
        completedCoinAmount: '0',
        paymentAmount: '0',
        createdCount: 0,
        cancelledCount: 0,
        disputesOpened: 0,
      },
      {
        key: '2026-12-07',
        completedCount: 0,
        completedCoinAmount: '0',
        paymentAmount: '0',
        createdCount: 1,
        cancelledCount: 0,
        disputesOpened: 0,
      },
      {
        key: '2026-12-08',
        completedCount: 2,
        completedCoinAmount: '1500',
        paymentAmount: '1500',
        createdCount: 1,
        cancelledCount: 0,
        disputesOpened: 0,
      },
      {
        key: '2026-12-09',
        completedCount: 0,
        completedCoinAmount: '0',
        paymentAmount: '0',
        createdCount: 1,
        cancelledCount: 1,
        disputesOpened: 1,
      },
    ]);

    // 주 단위: 12-07(월) 한 칸에 다 들어간다
    const weeks = await service.getSeries(
      { bucket: DashboardBucket.WEEK, from: '2026-11-30', to: '2026-12-09' },
      NOW,
    );
    expect(
      weeks.items.map((i) => [i.key, i.completedCount, i.createdCount]),
    ).toEqual([
      ['2026-11-30', 0, 0],
      ['2026-12-07', 2, 3],
    ]);
  });
});
