import { ConfigService } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';

import { CoinService } from '../../../src/modules/coins/coin.service';
import { CoinLedgerEntryEntity } from '../../../src/modules/coins/infrastructure/entities/coin-ledger-entry.entity';
import { CoinPurchaseEntity } from '../../../src/modules/coins/infrastructure/entities/coin-purchase.entity';
import { UserCoinLotEntity } from '../../../src/modules/coins/infrastructure/entities/user-coin-lot.entity';
import { UserCoinWalletEntity } from '../../../src/modules/coins/infrastructure/entities/user-coin-wallet.entity';
import { PartnerAssetEntity } from '../../../src/modules/partners/infrastructure/entities/partner-asset.entity';
import { PartnerClientOriginEntity } from '../../../src/modules/partners/infrastructure/entities/partner-client-origin.entity';
import { PartnerClientScopeEntity } from '../../../src/modules/partners/infrastructure/entities/partner-client-scope.entity';
import { PartnerClientEntity } from '../../../src/modules/partners/infrastructure/entities/partner-client.entity';
import { PartnerExchangeJobEntity } from '../../../src/modules/partners/infrastructure/entities/partner-exchange-job.entity';
import { PartnerExchangeEntity } from '../../../src/modules/partners/infrastructure/entities/partner-exchange.entity';
import { PartnerPaymentIntentEntity } from '../../../src/modules/partners/infrastructure/entities/partner-payment-intent.entity';
import { PartnerEntity } from '../../../src/modules/partners/infrastructure/entities/partner.entity';
import { PartnerWebhookDeliveryEntity } from '../../../src/modules/partners/infrastructure/entities/partner-webhook-delivery.entity';
import { UserPartnerLinkEntity } from '../../../src/modules/partners/infrastructure/entities/user-partner-link.entity';
import { PartnerChargeSettlementService } from '../../../src/modules/partners/partner-charge-settlement.service';
import { PartnerCoinService } from '../../../src/modules/partners/partner-coin.service';
import { PartnerExchangeJobsService } from '../../../src/modules/partners/partner-exchange-jobs.service';
import { PartnerExchangeService } from '../../../src/modules/partners/partner-exchange.service';
import { PartnerFeePoliciesService } from '../../../src/modules/partners/partner-fee-policies.service';
import { PartnerPaymentIntentsService } from '../../../src/modules/partners/partner-payment-intents.service';
import { PartnerWebhookDeliveriesService } from '../../../src/modules/partners/partner-webhook-deliveries.service';
import { UserStatus } from '../../../src/modules/users/domain/enums/user-status.enum';
import { UserEntity } from '../../../src/modules/users/infrastructure/entities/user.entity';
import { UserService } from '../../../src/modules/users/user.service';

export type PartnerIntModule = {
  module: TestingModule;
  exchangeService: PartnerExchangeService;
  intentsService: PartnerPaymentIntentsService;
  partnerCoinService: PartnerCoinService;
  settlementService: PartnerChargeSettlementService;
  coinService: CoinService;
};

/**
 * Schedule/Worker 미등록.
 * TQ-2: 실 CoinService + Settlement (Webhook enqueue는 webhookUrl null이면 no-op).
 */
export async function createPartnerIntModule(
  dataSource: DataSource,
): Promise<PartnerIntModule> {
  const repo = <T extends object>(entity: new () => T): Repository<T> =>
    dataSource.getRepository(entity);

  const userService: Pick<UserService, 'findById' | 'verifyTransactionPin'> = {
    findById: async (id: string) => {
      const user = await repo(UserEntity).findOne({ where: { id } });
      if (!user) return null;
      return user as Awaited<ReturnType<UserService['findById']>>;
    },
    verifyTransactionPin: async () => undefined,
  };

  const module = await Test.createTestingModule({
    providers: [
      PartnerExchangeService,
      PartnerPaymentIntentsService,
      PartnerCoinService,
      PartnerExchangeJobsService,
      PartnerChargeSettlementService,
      CoinService,
      PartnerWebhookDeliveriesService,
      {
        provide: PartnerFeePoliciesService,
        useValue: {
          findApplicableActivePolicy: async () => null,
        },
      },
      { provide: UserService, useValue: userService },
      {
        provide: ConfigService,
        useValue: {
          get: () => undefined,
          getOrThrow: (key: string) => {
            throw new Error(`unexpected config ${key}`);
          },
        },
      },
      { provide: DataSource, useValue: dataSource },
      { provide: getRepositoryToken(PartnerEntity), useValue: repo(PartnerEntity) },
      {
        provide: getRepositoryToken(PartnerAssetEntity),
        useValue: repo(PartnerAssetEntity),
      },
      {
        provide: getRepositoryToken(PartnerExchangeEntity),
        useValue: repo(PartnerExchangeEntity),
      },
      {
        provide: getRepositoryToken(UserPartnerLinkEntity),
        useValue: repo(UserPartnerLinkEntity),
      },
      {
        provide: getRepositoryToken(PartnerPaymentIntentEntity),
        useValue: repo(PartnerPaymentIntentEntity),
      },
      {
        provide: getRepositoryToken(PartnerExchangeJobEntity),
        useValue: repo(PartnerExchangeJobEntity),
      },
      {
        provide: getRepositoryToken(PartnerClientOriginEntity),
        useValue: repo(PartnerClientOriginEntity),
      },
      {
        provide: getRepositoryToken(PartnerClientScopeEntity),
        useValue: repo(PartnerClientScopeEntity),
      },
      {
        provide: getRepositoryToken(PartnerClientEntity),
        useValue: repo(PartnerClientEntity),
      },
      {
        provide: getRepositoryToken(PartnerWebhookDeliveryEntity),
        useValue: repo(PartnerWebhookDeliveryEntity),
      },
      {
        provide: getRepositoryToken(UserCoinWalletEntity),
        useValue: repo(UserCoinWalletEntity),
      },
      {
        provide: getRepositoryToken(UserCoinLotEntity),
        useValue: repo(UserCoinLotEntity),
      },
      {
        provide: getRepositoryToken(CoinLedgerEntryEntity),
        useValue: repo(CoinLedgerEntryEntity),
      },
      {
        provide: getRepositoryToken(CoinPurchaseEntity),
        useValue: repo(CoinPurchaseEntity),
      },
      {
        provide: getRepositoryToken(UserEntity),
        useValue: repo(UserEntity),
      },
    ],
  }).compile();

  return {
    module,
    exchangeService: module.get(PartnerExchangeService),
    intentsService: module.get(PartnerPaymentIntentsService),
    partnerCoinService: module.get(PartnerCoinService),
    settlementService: module.get(PartnerChargeSettlementService),
    coinService: module.get(CoinService),
  };
}

export function isActiveUser(user: UserEntity | null): boolean {
  return user?.status === UserStatus.ACTIVE;
}
