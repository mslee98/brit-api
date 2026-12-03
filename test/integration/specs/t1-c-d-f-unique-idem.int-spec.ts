import { randomUUID } from 'crypto';
import { DataSource } from 'typeorm';

import { PartnerCoinLedgerEntryType } from '../../../src/modules/partners/domain/enums/partner-coin-ledger-entry-type.enum';
import { PartnerExchangeJobStatus } from '../../../src/modules/partners/domain/enums/partner-exchange-job-status.enum';
import { PartnerExchangeJobType } from '../../../src/modules/partners/domain/enums/partner-exchange-job-type.enum';
import { PartnerExchangeStatus } from '../../../src/modules/partners/domain/enums/partner-exchange-status.enum';
import { PartnerExchangeType } from '../../../src/modules/partners/domain/enums/partner-exchange-type.enum';
import { PartnerPaymentIntentStatus } from '../../../src/modules/partners/domain/enums/partner-payment-intent-status.enum';
import { PartnerCoinLedgerEntryEntity } from '../../../src/modules/partners/infrastructure/entities/partner-coin-ledger-entry.entity';
import { PartnerCoinWalletEntity } from '../../../src/modules/partners/infrastructure/entities/partner-coin-wallet.entity';
import { PartnerExchangeJobEntity } from '../../../src/modules/partners/infrastructure/entities/partner-exchange-job.entity';
import { PartnerExchangeEntity } from '../../../src/modules/partners/infrastructure/entities/partner-exchange.entity';
import { PartnerPaymentIntentEntity } from '../../../src/modules/partners/infrastructure/entities/partner-payment-intent.entity';
import { PartnerCoinService } from '../../../src/modules/partners/partner-coin.service';
import {
  expectCreditLimitExceeded,
  expectPostgresUniqueViolation,
} from '../setup/assert-helpers';
import {
  seedRedeemFixture,
  seedRedeemIntent,
} from '../setup/fixtures';
import {
  destroySharedIntegrationDataSource,
  withPartnerIntModule,
} from '../setup/harness';

describe('T1-c UNIQUE · Service 멱등 · T1-d · T1-f', () => {
  afterAll(async () => {
    await destroySharedIntegrationDataSource();
  });

  it('T1-c DB: (partner_id, idempotency_key) 중복 INSERT → 23505', async () => {
    await withPartnerIntModule(async ({ ds }) => {
      const fixture = await seedRedeemFixture(ds);
      const key = `dup-key-${randomUUID()}`;
      await insertMinimalExchange(ds, fixture, key, '1000');
      try {
        await insertMinimalExchange(ds, fixture, key, '1000');
        fail('expected unique violation');
      } catch (error) {
        expectPostgresUniqueViolation(error);
      }
    });
  });

  it('T1-c DB: partner_exchange_jobs(partner_exchange_id) 중복 → 23505', async () => {
    await withPartnerIntModule(async ({ ds }) => {
      const fixture = await seedRedeemFixture(ds);
      const exchange = await insertMinimalExchange(
        ds,
        fixture,
        `job-ux-${randomUUID()}`,
        '1000',
      );
      const jobRepo = ds.getRepository(PartnerExchangeJobEntity);
      await jobRepo.save(
        jobRepo.create({
          partnerExchangeId: exchange.id,
          jobType: PartnerExchangeJobType.DEBIT,
          status: PartnerExchangeJobStatus.PENDING,
          attemptCount: 0,
          nextRunAt: new Date(),
          lockedBy: null,
          leaseExpiresAt: null,
          fenceToken: '0',
          lastErrorCode: null,
          completedAt: null,
        }),
      );
      try {
        await jobRepo.save(
          jobRepo.create({
            partnerExchangeId: exchange.id,
            jobType: PartnerExchangeJobType.DEBIT,
            status: PartnerExchangeJobStatus.PENDING,
            attemptCount: 0,
            nextRunAt: new Date(),
            lockedBy: null,
            leaseExpiresAt: null,
            fenceToken: '0',
            lastErrorCode: null,
            completedAt: null,
          }),
        );
        fail('expected unique violation');
      } catch (error) {
        expectPostgresUniqueViolation(error);
      }
    });
  });

  it('T1-c Service: 동일 intent:{id} hold 10회 → exchange/job/locked/ledger 각 1', async () => {
    await withPartnerIntModule(async ({ ds, exchangeService }) => {
      const fixture = await seedRedeemFixture(ds, {
        redeemable: '100000',
        creditLimit: '100000',
      });
      const idempotencyKey = `intent:${randomUUID()}`;
      const dto = {
        idempotencyKey,
        partnerUserKey: fixture.partnerUserKey,
        amount: '15000',
        assetCode: 'POINT',
      };

      const results = [];
      for (let i = 0; i < 10; i += 1) {
        results.push(
          await exchangeService.beginRedeemHold(
            fixture.partner.id,
            fixture.client.id,
            dto,
          ),
        );
      }
      const ids = new Set(results.map((r) => r.id));
      expect(ids.size).toBe(1);

      expect(
        await ds.getRepository(PartnerExchangeEntity).count({
          where: { partnerId: fixture.partner.id },
        }),
      ).toBe(1);
      expect(await ds.getRepository(PartnerExchangeJobEntity).count()).toBe(1);

      const wallet = await ds
        .getRepository(PartnerCoinWalletEntity)
        .findOneOrFail({ where: { partnerId: fixture.partner.id } });
      expect(wallet.lockedBalance).toBe('15000');

      expect(
        await ds.getRepository(PartnerCoinLedgerEntryEntity).count({
          where: {
            partnerId: fixture.partner.id,
            entryType: PartnerCoinLedgerEntryType.REDEEM_RESERVE,
          },
        }),
      ).toBe(1);
    });
  });

  it('T1-d: 한도 부족 reserve → wallet·ledger 무변경', async () => {
    await withPartnerIntModule(async ({ ds }) => {
      const fixture = await seedRedeemFixture(ds, {
        redeemable: '10000',
        availableBalance: '0',
        lockedBalance: '0',
        creditLimit: '10000',
      });
      const coin = new PartnerCoinService();
      const before = await ds
        .getRepository(PartnerCoinWalletEntity)
        .findOneOrFail({ where: { partnerId: fixture.partner.id } });

      try {
        await ds.transaction(async (manager) => {
          await coin.reserve(manager, {
            partnerId: fixture.partner.id,
            amount: '10001',
            entryType: PartnerCoinLedgerEntryType.REDEEM_RESERVE,
            referenceType: 'PARTNER_EXCHANGE',
            referenceId: null,
          });
        });
        fail('expected credit limit exceeded');
      } catch (error) {
        expectCreditLimitExceeded(error);
      }

      const after = await ds
        .getRepository(PartnerCoinWalletEntity)
        .findOneOrFail({ where: { partnerId: fixture.partner.id } });
      expect(after.lockedBalance).toBe(before.lockedBalance);
      expect(after.availableBalance).toBe(before.availableBalance);
      expect(
        await ds.getRepository(PartnerCoinLedgerEntryEntity).count({
          where: { partnerId: fixture.partner.id },
        }),
      ).toBe(0);
    });
  });

  it('T1-f: 동일 Intent authorize/hold 중복 → exchange·job·예약 1회', async () => {
    await withPartnerIntModule(async ({ ds, intentsService }) => {
      const fixture = await seedRedeemFixture(ds, {
        redeemable: '100000',
        creditLimit: '100000',
      });
      const intent = await seedRedeemIntent(ds, fixture, '20000');

      const first = await intentsService.authorize(
        intent.id,
        fixture.user.id,
        { pin: '123456' },
      );
      expect(first.status).toBe(PartnerPaymentIntentStatus.PAYMENT_PROCESSING);

      const second = await intentsService.authorize(
        intent.id,
        fixture.user.id,
        { pin: '123456' },
      );
      expect(second.status).toBe(PartnerPaymentIntentStatus.PAYMENT_PROCESSING);
      expect(second.partnerExchangeId ?? first.partnerExchangeId).toBeTruthy();

      expect(
        await ds.getRepository(PartnerExchangeEntity).count({
          where: { partnerId: fixture.partner.id },
        }),
      ).toBe(1);
      expect(await ds.getRepository(PartnerExchangeJobEntity).count()).toBe(1);

      const wallet = await ds
        .getRepository(PartnerCoinWalletEntity)
        .findOneOrFail({ where: { partnerId: fixture.partner.id } });
      expect(wallet.lockedBalance).toBe('20000');

      const fresh = await ds
        .getRepository(PartnerPaymentIntentEntity)
        .findOneOrFail({ where: { id: intent.id } });
      expect(fresh.status).toBe(PartnerPaymentIntentStatus.PAYMENT_PROCESSING);
      expect(fresh.partnerExchangeId).toBeTruthy();
    });
  });
});

async function insertMinimalExchange(
  ds: DataSource,
  fixture: Awaited<ReturnType<typeof seedRedeemFixture>>,
  idempotencyKey: string,
  amount: string,
): Promise<PartnerExchangeEntity> {
  const repo = ds.getRepository(PartnerExchangeEntity);
  return repo.save(
    repo.create({
      exchangeNumber: `RD-${randomUUID().slice(0, 10)}`,
      idempotencyKey,
      userPartnerLinkId: fixture.link.id,
      userId: fixture.user.id,
      partnerId: fixture.partner.id,
      partnerAssetId: fixture.asset.id,
      partnerClientId: fixture.client.id,
      exchangeType: PartnerExchangeType.REDEEM,
      amount,
      status: PartnerExchangeStatus.REQUESTED,
      partnerTransactionId: null,
      requestedAt: new Date(),
    }),
  );
}
