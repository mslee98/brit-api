import { DataSource } from 'typeorm';

import { PartnerCoinLedgerEntryType } from '../../../src/modules/partners/domain/enums/partner-coin-ledger-entry-type.enum';
import { PartnerCoinLedgerEntryEntity } from '../../../src/modules/partners/infrastructure/entities/partner-coin-ledger-entry.entity';
import { PartnerCoinWalletEntity } from '../../../src/modules/partners/infrastructure/entities/partner-coin-wallet.entity';
import { PartnerExchangeJobEntity } from '../../../src/modules/partners/infrastructure/entities/partner-exchange-job.entity';
import { PartnerExchangeEntity } from '../../../src/modules/partners/infrastructure/entities/partner-exchange.entity';
import {
  dropJobInsertFailureTrigger,
  installJobInsertFailureTrigger,
} from '../setup/failure-trigger';
import {
  seedExistingRedeemReservation,
  seedRedeemFixture,
} from '../setup/fixtures';
import {
  destroySharedIntegrationDataSource,
  withPartnerIntModule,
} from '../setup/harness';

describe('T1-b beginRedeemHold rollback (job INSERT trigger)', () => {
  afterAll(async () => {
    await destroySharedIntegrationDataSource();
  });

  afterEach(async () => {
    // drop은 withPartnerIntModule 안 ds에서도 호출 — 공유 DS에 잔존 방지
  });

  it('Job enqueue 실패 시 locked·ledger·exchange·job 전부 롤백 · 타 예약 불변', async () => {
    await withPartnerIntModule(async ({ ds, exchangeService }) => {
      const fixture = await seedRedeemFixture(ds, {
        redeemable: '100000',
        availableBalance: '0',
        lockedBalance: '0',
        creditLimit: '100000',
      });
      const other = await seedExistingRedeemReservation(ds, fixture, '10000');
      const beforeOtherLocked = (
        await ds.getRepository(PartnerCoinWalletEntity).findOneOrFail({
          where: { partnerId: fixture.partner.id },
        })
      ).lockedBalance;
      expect(beforeOtherLocked).toBe('10000');

      await installJobInsertFailureTrigger(ds);
      try {
        await expect(
          exchangeService.beginRedeemHold(fixture.partner.id, fixture.client.id, {
            idempotencyKey: `intent:fail-${Date.now()}`,
            partnerUserKey: fixture.partnerUserKey,
            amount: '25000',
            assetCode: 'POINT',
          }),
        ).rejects.toThrow(/brit_int_injected_job_failure/);
      } finally {
        await dropJobInsertFailureTrigger(ds);
      }

      await assertCleanAfterFailedHold(ds, fixture.partner.id, other.id, '10000');
    });
  });
});

async function assertCleanAfterFailedHold(
  ds: DataSource,
  partnerId: string,
  otherExchangeId: string,
  expectedOtherLocked: string,
): Promise<void> {
  const wallet = await ds.getRepository(PartnerCoinWalletEntity).findOneOrFail({
    where: { partnerId },
  });
  expect(wallet.lockedBalance).toBe(expectedOtherLocked);
  expect(wallet.availableBalance).toBe('0');

  const exchanges = await ds.getRepository(PartnerExchangeEntity).find({
    where: { partnerId },
  });
  expect(exchanges).toHaveLength(1);
  expect(exchanges[0].id).toBe(otherExchangeId);

  const jobs = await ds.getRepository(PartnerExchangeJobEntity).count();
  expect(jobs).toBe(0);

  const reserves = await ds.getRepository(PartnerCoinLedgerEntryEntity).count({
    where: {
      partnerId,
      entryType: PartnerCoinLedgerEntryType.REDEEM_RESERVE,
    },
  });
  expect(reserves).toBe(0);
}
