import { PartnerCoinLedgerEntryType } from '../../../src/modules/partners/domain/enums/partner-coin-ledger-entry-type.enum';
import { PartnerPaymentIntentStatus } from '../../../src/modules/partners/domain/enums/partner-payment-intent-status.enum';
import { PartnerCoinLedgerEntryEntity } from '../../../src/modules/partners/infrastructure/entities/partner-coin-ledger-entry.entity';
import { PartnerCoinWalletEntity } from '../../../src/modules/partners/infrastructure/entities/partner-coin-wallet.entity';
import { PartnerExchangeJobEntity } from '../../../src/modules/partners/infrastructure/entities/partner-exchange-job.entity';
import { PartnerExchangeEntity } from '../../../src/modules/partners/infrastructure/entities/partner-exchange.entity';
import { PartnerPaymentIntentEntity } from '../../../src/modules/partners/infrastructure/entities/partner-payment-intent.entity';
import { getHttpExceptionCode } from '../setup/assert-helpers';
import {
  dropJobInsertFailureTrigger,
  installJobInsertFailureTrigger,
} from '../setup/failure-trigger';
import { seedRedeemFixture, seedRedeemIntent } from '../setup/fixtures';
import {
  destroySharedIntegrationDataSource,
  withPartnerIntModule,
} from '../setup/harness';

describe('T1-g Intent FAILED after hold failure', () => {
  afterAll(async () => {
    await destroySharedIntegrationDataSource();
  });

  it('authorize hold 실패 → Intent FAILED · wallet/exchange/job 클린 · 재 authorize 거절', async () => {
    await withPartnerIntModule(async ({ ds, intentsService }) => {
      const fixture = await seedRedeemFixture(ds, {
        redeemable: '100000',
        creditLimit: '100000',
      });
      const intent = await seedRedeemIntent(ds, fixture, '30000');

      await installJobInsertFailureTrigger(ds);
      try {
        await expect(
          intentsService.authorize(intent.id, fixture.user.id, {
            pin: '123456',
          }),
        ).rejects.toThrow(/brit_int_injected_job_failure/);
      } finally {
        await dropJobInsertFailureTrigger(ds);
      }

      const failed = await ds
        .getRepository(PartnerPaymentIntentEntity)
        .findOneOrFail({ where: { id: intent.id } });
      expect(failed.status).toBe(PartnerPaymentIntentStatus.FAILED);
      expect(failed.status).not.toBe(
        PartnerPaymentIntentStatus.USER_AUTHORIZED,
      );
      expect(failed.partnerExchangeId).toBeNull();

      const wallet = await ds
        .getRepository(PartnerCoinWalletEntity)
        .findOneOrFail({ where: { partnerId: fixture.partner.id } });
      expect(wallet.lockedBalance).toBe('0');
      expect(await ds.getRepository(PartnerExchangeEntity).count()).toBe(0);
      expect(await ds.getRepository(PartnerExchangeJobEntity).count()).toBe(0);
      expect(
        await ds.getRepository(PartnerCoinLedgerEntryEntity).count({
          where: {
            partnerId: fixture.partner.id,
            entryType: PartnerCoinLedgerEntryType.REDEEM_RESERVE,
          },
        }),
      ).toBe(0);

      try {
        await intentsService.authorize(intent.id, fixture.user.id, {
          pin: '123456',
        });
        fail('expected re-authorize rejection');
      } catch (error) {
        expect(getHttpExceptionCode(error)).toBe(
          'PARTNER_PAYMENT_INTENT_NOT_AUTHORIZABLE',
        );
      }

      // 잔여 제품 위험(문서화): FAILED Intent는 CREATED로 복귀하지 않음 → 신규 Intent 필요
      expect(failed.status).toBe(PartnerPaymentIntentStatus.FAILED);
    });
  });
});
