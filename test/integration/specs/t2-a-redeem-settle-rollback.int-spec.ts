/**
 * TQ-2 T2-a: 외부 SUCCEEDED + settle 중 MS credit throw → FAILED 금지 · 예약 유지 · 재시도 COMPLETED
 */
import {
  assertRedeemSettleCompleted,
  assertRedeemSettleRolledBack,
} from '../setup/assert-helpers';
import {
  dropCoinLedgerInsertFailureTrigger,
  installCoinLedgerInsertFailureTrigger,
} from '../setup/failure-trigger';
import { seedReadyRedeemForSettle } from '../setup/fixtures';
import {
  destroySharedIntegrationDataSource,
  withPartnerIntModule,
} from '../setup/harness';

describe('T2-a REDEEM settle rollback (coin_ledger INSERT trigger)', () => {
  afterAll(async () => {
    await destroySharedIntegrationDataSource();
  });

  it('creditSellable throw → 예약 유지 · 재시도 COMPLETED', async () => {
    await withPartnerIntModule(async ({ ds, settlementService }) => {
      const ready = await seedReadyRedeemForSettle(ds, '25000');

      await installCoinLedgerInsertFailureTrigger(ds);
      try {
        await expect(
          settlementService.commitRedeem(ready.exchange.id),
        ).rejects.toThrow(/brit_int_injected_settle_failure/);
      } finally {
        await dropCoinLedgerInsertFailureTrigger(ds);
      }

      await assertRedeemSettleRolledBack(ds, {
        exchangeId: ready.exchange.id,
        partnerId: ready.fixture.partner.id,
        userId: ready.fixture.user.id,
        amount: ready.amount,
      });

      const result = await settlementService.commitRedeem(ready.exchange.id);
      expect(result).toMatchObject({
        exchangeId: ready.exchange.id,
        status: 'COMPLETED',
        alreadySettled: false,
      });

      await assertRedeemSettleCompleted(ds, {
        exchangeId: ready.exchange.id,
        partnerId: ready.fixture.partner.id,
        userId: ready.fixture.user.id,
        amount: ready.amount,
      });
    });
  });
});
