/**
 * TQ-2 T2-b: CHARGE SUCCEEDED + settle 중 throw → MS locked 유지(unlock 금지) · 재시도 COMPLETED
 */
import {
  assertChargeSettleCompleted,
  assertChargeSettleRolledBack,
} from '../setup/assert-helpers';
import {
  dropCoinLedgerInsertFailureTrigger,
  installCoinLedgerInsertFailureTrigger,
} from '../setup/failure-trigger';
import { seedReadyChargeForSettle } from '../setup/fixtures';
import {
  destroySharedIntegrationDataSource,
  withPartnerIntModule,
} from '../setup/harness';

describe('T2-b CHARGE settle unlock symmetry (coin_ledger INSERT trigger)', () => {
  afterAll(async () => {
    await destroySharedIntegrationDataSource();
  });

  it('consumeLocked throw → MS locked 유지 · 재시도 COMPLETED', async () => {
    await withPartnerIntModule(async ({ ds, settlementService }) => {
      const ready = await seedReadyChargeForSettle(ds, '25000');

      await installCoinLedgerInsertFailureTrigger(ds);
      try {
        await expect(
          settlementService.commit(ready.exchange.id),
        ).rejects.toThrow(/brit_int_injected_settle_failure/);
      } finally {
        await dropCoinLedgerInsertFailureTrigger(ds);
      }

      await assertChargeSettleRolledBack(ds, {
        exchangeId: ready.exchange.id,
        userId: ready.fixture.user.id,
        amount: ready.amount,
      });

      const result = await settlementService.commit(ready.exchange.id);
      expect(result).toMatchObject({
        exchangeId: ready.exchange.id,
        status: 'COMPLETED',
        alreadySettled: false,
      });

      await assertChargeSettleCompleted(ds, {
        exchangeId: ready.exchange.id,
        partnerId: ready.fixture.partner.id,
        userId: ready.fixture.user.id,
        amount: ready.amount,
      });
    });
  });
});
