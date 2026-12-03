import { randomUUID } from 'crypto';
import { DataSource } from 'typeorm';

import { PartnerClientEnvironment } from '../../../src/modules/partners/domain/enums/partner-client-environment.enum';
import { PartnerClientProcessingModel } from '../../../src/modules/partners/domain/enums/partner-client-processing-model.enum';
import { PartnerClientScopeCode } from '../../../src/modules/partners/domain/enums/partner-client-scope-code.enum';
import { PartnerClientStatus } from '../../../src/modules/partners/domain/enums/partner-client-status.enum';
import { PartnerClientType } from '../../../src/modules/partners/domain/enums/partner-client-type.enum';
import { PartnerCoinWalletStatus } from '../../../src/modules/partners/domain/enums/partner-coin-wallet-status.enum';
import { PartnerExchangeStatus } from '../../../src/modules/partners/domain/enums/partner-exchange-status.enum';
import { PartnerExchangeType } from '../../../src/modules/partners/domain/enums/partner-exchange-type.enum';
import { PartnerPaymentIntentStatus } from '../../../src/modules/partners/domain/enums/partner-payment-intent-status.enum';
import { PartnerStatus } from '../../../src/modules/partners/domain/enums/partner-status.enum';
import { UserPartnerLinkStatus } from '../../../src/modules/partners/domain/enums/user-partner-link-status.enum';
import { PartnerAssetEntity } from '../../../src/modules/partners/infrastructure/entities/partner-asset.entity';
import { PartnerClientEntity } from '../../../src/modules/partners/infrastructure/entities/partner-client.entity';
import { PartnerClientScopeEntity } from '../../../src/modules/partners/infrastructure/entities/partner-client-scope.entity';
import { PartnerCoinWalletEntity } from '../../../src/modules/partners/infrastructure/entities/partner-coin-wallet.entity';
import { PartnerExchangeEntity } from '../../../src/modules/partners/infrastructure/entities/partner-exchange.entity';
import { PartnerPaymentIntentEntity } from '../../../src/modules/partners/infrastructure/entities/partner-payment-intent.entity';
import { PartnerEntity } from '../../../src/modules/partners/infrastructure/entities/partner.entity';
import { UserPartnerLinkEntity } from '../../../src/modules/partners/infrastructure/entities/user-partner-link.entity';
import { UserStatus } from '../../../src/modules/users/domain/enums/user-status.enum';
import { UserEntity } from '../../../src/modules/users/infrastructure/entities/user.entity';

export type RedeemFixture = {
  partner: PartnerEntity;
  client: PartnerClientEntity;
  asset: PartnerAssetEntity;
  user: UserEntity;
  link: UserPartnerLinkEntity;
  wallet: PartnerCoinWalletEntity;
  partnerUserKey: string;
};

export type SeedRedeemOptions = {
  /** available + credit - locked 기준 여력. 기본 100_000 (available=0, credit=100000) */
  redeemable?: string;
  availableBalance?: string;
  lockedBalance?: string;
  creditLimit?: string;
  partnerCode?: string;
};

export async function seedRedeemFixture(
  ds: DataSource,
  options: SeedRedeemOptions = {},
): Promise<RedeemFixture> {
  const partnerUserKey = `puk-${randomUUID().slice(0, 8)}`;
  const redeemable = options.redeemable ?? '100000';
  const availableBalance = options.availableBalance ?? '0';
  const lockedBalance = options.lockedBalance ?? '0';
  const creditLimit =
    options.creditLimit ??
    String(BigInt(redeemable) - BigInt(availableBalance) + BigInt(lockedBalance));

  const partner = await ds.getRepository(PartnerEntity).save(
    ds.getRepository(PartnerEntity).create({
      code: options.partnerCode ?? `INT${randomUUID().slice(0, 6).toUpperCase()}`,
      name: 'Int Partner',
      status: PartnerStatus.ACTIVE,
      contactName: 'Int',
      contactPhone: '01000000000',
      contactEmail: 'int@example.com',
      contactTelegram: null,
      memo: null,
    }),
  );

  const client = await ds.getRepository(PartnerClientEntity).save(
    ds.getRepository(PartnerClientEntity).create({
      partnerId: partner.id,
      clientId: `cli_${randomUUID().replace(/-/g, '').slice(0, 16)}`,
      clientType: PartnerClientType.SERVER,
      environment: PartnerClientEnvironment.SANDBOX,
      name: 'Int Client',
      webhookUrl: null,
      processingModel: PartnerClientProcessingModel.BRIT_OPERATIONS,
      status: PartnerClientStatus.ACTIVE,
    }),
  );

  await ds.getRepository(PartnerClientScopeEntity).save([
    ds.getRepository(PartnerClientScopeEntity).create({
      partnerClientId: client.id,
      scopeCode: PartnerClientScopeCode.EXCHANGE_REDEEM,
    }),
    ds.getRepository(PartnerClientScopeEntity).create({
      partnerClientId: client.id,
      scopeCode: PartnerClientScopeCode.EXCHANGE_CHARGE,
    }),
  ]);

  const asset = await ds.getRepository(PartnerAssetEntity).save(
    ds.getRepository(PartnerAssetEntity).create({
      partnerId: partner.id,
      assetCode: 'POINT',
      assetName: 'Point',
      assetType: 'POINT',
      exchangeRateNumerator: '1',
      exchangeRateDenominator: '1',
      isActive: true,
    }),
  );

  const userRepo = ds.getRepository(UserEntity);
  let user = await userRepo.save(
    userRepo.create({
      loginId: `int_${randomUUID().slice(0, 10)}`,
      passwordHash: 'x',
      phoneE164: `+8210${String(Date.now()).slice(-8)}`,
      status: UserStatus.PENDING,
    }),
  );
  user.status = UserStatus.ACTIVE;
  user.approvedAt = new Date();
  user.approvedByUserId = user.id;
  user = await userRepo.save(user);

  const link = await ds.getRepository(UserPartnerLinkEntity).save(
    ds.getRepository(UserPartnerLinkEntity).create({
      userId: user.id,
      partnerId: partner.id,
      partnerUserKey,
      status: UserPartnerLinkStatus.ACTIVE,
      linkedAt: new Date(),
      unlinkedAt: null,
      exceptionApprovedByUserId: null,
      exceptionReason: null,
    }),
  );

  const wallet = await ds.getRepository(PartnerCoinWalletEntity).save(
    ds.getRepository(PartnerCoinWalletEntity).create({
      partnerId: partner.id,
      availableBalance,
      lockedBalance,
      creditLimit,
      status: PartnerCoinWalletStatus.ACTIVE,
    }),
  );

  return { partner, client, asset, user, link, wallet, partnerUserKey };
}

/** 다른 exchange의 예약을 남겨 T1-b 불변성 검증용 */
export async function seedExistingRedeemReservation(
  ds: DataSource,
  fixture: RedeemFixture,
  amount: string,
): Promise<PartnerExchangeEntity> {
  const exchange = await ds.getRepository(PartnerExchangeEntity).save(
    ds.getRepository(PartnerExchangeEntity).create({
      exchangeNumber: `RD-INT-${randomUUID().slice(0, 8)}`,
      idempotencyKey: `seed-reserve-${randomUUID()}`,
      userPartnerLinkId: fixture.link.id,
      userId: fixture.user.id,
      partnerId: fixture.partner.id,
      partnerAssetId: fixture.asset.id,
      partnerClientId: fixture.client.id,
      exchangeType: PartnerExchangeType.REDEEM,
      amount,
      status: PartnerExchangeStatus.ASSET_LOCKED,
      partnerTransactionId: null,
      requestedAt: new Date(),
      assetLockedAt: new Date(),
    }),
  );

  const walletRepo = ds.getRepository(PartnerCoinWalletEntity);
  const wallet = await walletRepo.findOneOrFail({
    where: { partnerId: fixture.partner.id },
  });
  wallet.lockedBalance = String(BigInt(wallet.lockedBalance) + BigInt(amount));
  await walletRepo.save(wallet);

  return exchange;
}

export async function seedRedeemIntent(
  ds: DataSource,
  fixture: RedeemFixture,
  amount: string,
  externalOrderId = `ord-${randomUUID()}`,
): Promise<PartnerPaymentIntentEntity> {
  const now = new Date();
  return ds.getRepository(PartnerPaymentIntentEntity).save(
    ds.getRepository(PartnerPaymentIntentEntity).create({
      partnerId: fixture.partner.id,
      partnerClientId: fixture.client.id,
      externalOrderId,
      exchangeType: PartnerExchangeType.REDEEM,
      partnerUserKey: fixture.partnerUserKey,
      amount,
      feeAmount: '0',
      feePolicyId: null,
      totalDebit: amount,
      amountLockedAt: now,
      assetCode: fixture.asset.assetCode,
      returnOrigin: 'http://localhost:3999',
      status: PartnerPaymentIntentStatus.CREATED,
      expiresAt: new Date(now.getTime() + 10 * 60 * 1000),
      authorizedUserId: null,
      partnerExchangeId: null,
      authorizedAt: null,
      completedAt: null,
      failedAt: null,
      cancelledAt: null,
      failureCode: null,
      failureMessage: null,
      metadata: null,
    }),
  );
}
