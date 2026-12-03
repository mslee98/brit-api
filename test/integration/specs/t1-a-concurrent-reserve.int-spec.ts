import { PartnerCoinLedgerEntryType } from '../../../src/modules/partners/domain/enums/partner-coin-ledger-entry-type.enum';
import { PartnerCoinService } from '../../../src/modules/partners/partner-coin.service';
import { PartnerCoinLedgerEntryEntity } from '../../../src/modules/partners/infrastructure/entities/partner-coin-ledger-entry.entity';
import { PartnerCoinWalletEntity } from '../../../src/modules/partners/infrastructure/entities/partner-coin-wallet.entity';
import { expectCreditLimitExceeded } from '../setup/assert-helpers';
import { createIntegrationDataSource } from '../setup/create-data-source';
import { seedRedeemFixture } from '../setup/fixtures';
import {
  destroySharedIntegrationDataSource,
  resetIntegrationDb,
} from '../setup/harness';

describe('T1-a concurrent reserve (dual connection row lock)', () => {
  afterAll(async () => {
    await destroySharedIntegrationDataSource();
  });

  it('A reserve(80k) 성공 · B reserve(80k)는 한도 부족으로 실패 · locked=80k', async () => {
    const dsShared = await resetIntegrationDb();
    const fixture = await seedRedeemFixture(dsShared, {
      redeemable: '100000',
      availableBalance: '0',
      lockedBalance: '0',
      creditLimit: '100000',
    });

    const dsA = createIntegrationDataSource({ poolMax: 2 });
    const dsB = createIntegrationDataSource({ poolMax: 2 });
    await dsA.initialize();
    await dsB.initialize();

    const coinA = new PartnerCoinService();
    const coinB = new PartnerCoinService();

    let releaseB: () => void = () => undefined;
    const bMayEnter = new Promise<void>((resolve) => {
      releaseB = resolve;
    });

    const runA = dsA.transaction(async (manager) => {
      await coinA.ensureWallet(manager, fixture.partner.id);
      releaseB();
      // B가 FOR UPDATE 대기열에 들어가도록 잠시 유지
      await new Promise((r) => setTimeout(r, 80));
      await coinA.reserve(manager, {
        partnerId: fixture.partner.id,
        amount: '80000',
        entryType: PartnerCoinLedgerEntryType.REDEEM_RESERVE,
        referenceType: 'PARTNER_EXCHANGE',
        referenceId: null,
        description: 'T1-a A',
      });
    });

    const runB = (async () => {
      await bMayEnter;
      await dsB.transaction(async (manager) => {
        await coinB.reserve(manager, {
          partnerId: fixture.partner.id,
          amount: '80000',
          entryType: PartnerCoinLedgerEntryType.REDEEM_RESERVE,
          referenceType: 'PARTNER_EXCHANGE',
          referenceId: null,
          description: 'T1-a B',
        });
      });
    })();

    const [aResult, bResult] = await Promise.allSettled([runA, runB]);
    await dsA.destroy();
    await dsB.destroy();

    expect(aResult.status).toBe('fulfilled');
    expect(bResult.status).toBe('rejected');
    if (bResult.status === 'rejected') {
      expectCreditLimitExceeded(bResult.reason);
    }

    const wallet = await dsShared
      .getRepository(PartnerCoinWalletEntity)
      .findOneOrFail({ where: { partnerId: fixture.partner.id } });
    expect(wallet.lockedBalance).toBe('80000');
    expect(wallet.availableBalance).toBe('0');

    const reserves = await dsShared
      .getRepository(PartnerCoinLedgerEntryEntity)
      .count({
        where: {
          partnerId: fixture.partner.id,
          entryType: PartnerCoinLedgerEntryType.REDEEM_RESERVE,
        },
      });
    expect(reserves).toBe(1);
  });
});
