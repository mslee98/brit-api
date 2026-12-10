import { randomUUID } from 'crypto';
import { DataSource } from 'typeorm';

import { CoinLotStatus } from '../../../src/modules/coins/domain/enums/coin-lot-status.enum';
import { CoinSourceType } from '../../../src/modules/coins/domain/enums/coin-source-type.enum';
import { CoinWalletStatus } from '../../../src/modules/coins/domain/enums/coin-wallet-status.enum';
import { UserCoinLotEntity } from '../../../src/modules/coins/infrastructure/entities/user-coin-lot.entity';
import { UserCoinWalletEntity } from '../../../src/modules/coins/infrastructure/entities/user-coin-wallet.entity';
import { FeeRoundingRule } from '../../../src/modules/partners/domain/enums/fee-rounding-rule.enum';
import { FeeSettlementCycle } from '../../../src/modules/partners/domain/enums/fee-settlement-cycle.enum';
import { PartnerClientEnvironment } from '../../../src/modules/partners/domain/enums/partner-client-environment.enum';
import { PartnerClientProcessingModel } from '../../../src/modules/partners/domain/enums/partner-client-processing-model.enum';
import { PartnerClientScopeCode } from '../../../src/modules/partners/domain/enums/partner-client-scope-code.enum';
import { PartnerClientStatus } from '../../../src/modules/partners/domain/enums/partner-client-status.enum';
import { PartnerClientType } from '../../../src/modules/partners/domain/enums/partner-client-type.enum';
import { PartnerCoinLedgerEntryType } from '../../../src/modules/partners/domain/enums/partner-coin-ledger-entry-type.enum';
import { PartnerCoinWalletStatus } from '../../../src/modules/partners/domain/enums/partner-coin-wallet-status.enum';
import { PartnerExchangeAttemptResult } from '../../../src/modules/partners/domain/enums/partner-exchange-attempt-result.enum';
import { PartnerExchangeAttemptType } from '../../../src/modules/partners/domain/enums/partner-exchange-attempt-type.enum';
import { PartnerExchangeStatus } from '../../../src/modules/partners/domain/enums/partner-exchange-status.enum';
import { PartnerExchangeType } from '../../../src/modules/partners/domain/enums/partner-exchange-type.enum';
import { PartnerExternalResultStatus } from '../../../src/modules/partners/domain/enums/partner-external-result-status.enum';
import { PartnerFeeTarget } from '../../../src/modules/partners/domain/enums/partner-fee-target.enum';
import { PartnerPaymentIntentStatus } from '../../../src/modules/partners/domain/enums/partner-payment-intent-status.enum';
import { PartnerStatus } from '../../../src/modules/partners/domain/enums/partner-status.enum';
import { UserPartnerLinkStatus } from '../../../src/modules/partners/domain/enums/user-partner-link-status.enum';
import { PartnerAssetEntity } from '../../../src/modules/partners/infrastructure/entities/partner-asset.entity';
import { PartnerClientEntity } from '../../../src/modules/partners/infrastructure/entities/partner-client.entity';
import { PartnerClientScopeEntity } from '../../../src/modules/partners/infrastructure/entities/partner-client-scope.entity';
import { PartnerCoinLedgerEntryEntity } from '../../../src/modules/partners/infrastructure/entities/partner-coin-ledger-entry.entity';
import { PartnerCoinWalletEntity } from '../../../src/modules/partners/infrastructure/entities/partner-coin-wallet.entity';
import { PartnerExchangeAttemptEntity } from '../../../src/modules/partners/infrastructure/entities/partner-exchange-attempt.entity';
import { PartnerExchangeCoinLotEntity } from '../../../src/modules/partners/infrastructure/entities/partner-exchange-coin-lot.entity';
import { PartnerExchangeEntity } from '../../../src/modules/partners/infrastructure/entities/partner-exchange.entity';
import { PartnerFeePolicyEntity } from '../../../src/modules/partners/infrastructure/entities/partner-fee-policy.entity';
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
      // 같은 ms에 여러 업체를 만들어도 phone unique가 겹치지 않게 난수로 만든다.
      phoneE164: `+8210${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`,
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

export type SettleReadyRedeem = {
  fixture: RedeemFixture;
  exchange: PartnerExchangeEntity;
  intent: PartnerPaymentIntentEntity;
  feePolicy: PartnerFeePolicyEntity;
  amount: string;
  partnerTransactionId: string;
};

export type SettleReadyCharge = {
  fixture: RedeemFixture;
  exchange: PartnerExchangeEntity;
  intent: PartnerPaymentIntentEntity;
  feePolicy: PartnerFeePolicyEntity;
  userWallet: UserCoinWalletEntity;
  userLot: UserCoinLotEntity;
  exchangeLot: PartnerExchangeCoinLotEntity;
  amount: string;
  partnerTransactionId: string;
};

async function seedFeePolicy(
  ds: DataSource,
  fixture: RedeemFixture,
  feeTarget: PartnerFeeTarget,
): Promise<PartnerFeePolicyEntity> {
  return ds.getRepository(PartnerFeePolicyEntity).save(
    ds.getRepository(PartnerFeePolicyEntity).create({
      partnerId: fixture.partner.id,
      feeTarget,
      feeRateBps: 0,
      fixedFeeAmount: '0',
      roundingRule: FeeRoundingRule.FLOOR,
      settlementCycle: FeeSettlementCycle.WEEKLY,
      settlementWeekday: 1,
      paymentDueDays: 3,
      effectiveFrom: new Date('2020-01-01T00:00:00.000Z'),
      effectiveTo: null,
      isActive: true,
      createdByUserId: fixture.user.id,
    }),
  );
}

async function seedUserCoinWallet(
  ds: DataSource,
  userId: string,
  overrides: Partial<UserCoinWalletEntity> = {},
): Promise<UserCoinWalletEntity> {
  return ds.getRepository(UserCoinWalletEntity).save(
    ds.getRepository(UserCoinWalletEntity).create({
      userId,
      nonSellableBalance: '0',
      sellableBalance: '0',
      lockedNonSellableBalance: '0',
      lockedSellableBalance: '0',
      pendingSellableBalance: '0',
      status: CoinWalletStatus.ACTIVE,
      ...overrides,
    }),
  );
}

/**
 * TQ-2 REDEEM: 외부 SUCCEEDED + 예약·증거·fee 스냅샷 준비. settle만 호출하면 된다.
 */
export async function seedReadyRedeemForSettle(
  ds: DataSource,
  amount = '25000',
): Promise<SettleReadyRedeem> {
  const fixture = await seedRedeemFixture(ds, {
    redeemable: '100000',
    availableBalance: '0',
    lockedBalance: amount,
    creditLimit: '100000',
  });
  const feePolicy = await seedFeePolicy(ds, fixture, PartnerFeeTarget.REDEEM);
  const partnerTransactionId = `ptx-redeem-${randomUUID().slice(0, 8)}`;
  const now = new Date();

  const exchange = await ds.getRepository(PartnerExchangeEntity).save(
    ds.getRepository(PartnerExchangeEntity).create({
      exchangeNumber: `RD-SET-${randomUUID().slice(0, 8)}`,
      idempotencyKey: `settle-redeem-${randomUUID()}`,
      userPartnerLinkId: fixture.link.id,
      userId: fixture.user.id,
      partnerId: fixture.partner.id,
      partnerAssetId: fixture.asset.id,
      partnerClientId: fixture.client.id,
      exchangeType: PartnerExchangeType.REDEEM,
      amount,
      status: PartnerExchangeStatus.PARTNER_PROCESSING,
      externalResultStatus: PartnerExternalResultStatus.SUCCEEDED,
      externalResultAt: now,
      partnerTransactionId,
      requestedAt: now,
      assetLockedAt: now,
    }),
  );

  await ds.getRepository(PartnerCoinLedgerEntryEntity).save(
    ds.getRepository(PartnerCoinLedgerEntryEntity).create({
      transactionId: randomUUID(),
      sequenceNo: 1,
      partnerId: fixture.partner.id,
      entryType: PartnerCoinLedgerEntryType.REDEEM_RESERVE,
      availableDelta: '0',
      lockedDelta: amount,
      referenceType: 'PARTNER_EXCHANGE',
      referenceId: exchange.id,
      description: 'seed reserve',
    }),
  );

  await ds.getRepository(PartnerExchangeAttemptEntity).save(
    ds.getRepository(PartnerExchangeAttemptEntity).create({
      partnerExchangeId: exchange.id,
      attemptNo: 1,
      attemptType: PartnerExchangeAttemptType.DEBIT,
      requestId: randomUUID(),
      requestHash: 'int-hash',
      result: PartnerExchangeAttemptResult.SUCCEEDED,
      partnerStatus: PartnerExternalResultStatus.SUCCEEDED,
      partnerTransactionId,
      httpStatus: 200,
      errorCode: null,
      errorMessage: null,
      startedAt: now,
      completedAt: now,
    }),
  );

  const intent = await ds.getRepository(PartnerPaymentIntentEntity).save(
    ds.getRepository(PartnerPaymentIntentEntity).create({
      partnerId: fixture.partner.id,
      partnerClientId: fixture.client.id,
      externalOrderId: `ord-settle-${randomUUID().slice(0, 8)}`,
      exchangeType: PartnerExchangeType.REDEEM,
      partnerUserKey: fixture.partnerUserKey,
      amount,
      feeAmount: '0',
      feePolicyId: feePolicy.id,
      totalDebit: amount,
      amountLockedAt: now,
      assetCode: fixture.asset.assetCode,
      returnOrigin: 'http://localhost:3999',
      status: PartnerPaymentIntentStatus.PAYMENT_PROCESSING,
      expiresAt: new Date(now.getTime() + 10 * 60 * 1000),
      authorizedUserId: fixture.user.id,
      partnerExchangeId: exchange.id,
      authorizedAt: now,
      completedAt: null,
      failedAt: null,
      cancelledAt: null,
      failureCode: null,
      failureMessage: null,
      metadata: null,
    }),
  );

  await seedUserCoinWallet(ds, fixture.user.id);

  return {
    fixture,
    exchange,
    intent,
    feePolicy,
    amount,
    partnerTransactionId,
  };
}

/**
 * TQ-2 CHARGE: MS locked + exchange lots + SUCCEEDED. settle만 호출하면 된다.
 */
export async function seedReadyChargeForSettle(
  ds: DataSource,
  amount = '25000',
): Promise<SettleReadyCharge> {
  const fixture = await seedRedeemFixture(ds, {
    redeemable: '100000',
    availableBalance: '0',
    lockedBalance: '0',
    creditLimit: '100000',
  });
  const feePolicy = await seedFeePolicy(ds, fixture, PartnerFeeTarget.CHARGE);
  const partnerTransactionId = `ptx-charge-${randomUUID().slice(0, 8)}`;
  const now = new Date();

  const userWallet = await seedUserCoinWallet(ds, fixture.user.id, {
    nonSellableBalance: '0',
    lockedNonSellableBalance: amount,
  });

  const userLot = await ds.getRepository(UserCoinLotEntity).save(
    ds.getRepository(UserCoinLotEntity).create({
      userId: fixture.user.id,
      sourceType: CoinSourceType.BRIT_PURCHASE,
      sourceId: null,
      originalAmount: amount,
      remainingAmount: '0',
      lockedAmount: amount,
      consumedAmount: '0',
      isSellable: false,
      status: CoinLotStatus.PARTIALLY_USED,
      availableAt: now,
      consumedAt: null,
    }),
  );

  const exchange = await ds.getRepository(PartnerExchangeEntity).save(
    ds.getRepository(PartnerExchangeEntity).create({
      exchangeNumber: `CH-SET-${randomUUID().slice(0, 8)}`,
      idempotencyKey: `settle-charge-${randomUUID()}`,
      userPartnerLinkId: fixture.link.id,
      userId: fixture.user.id,
      partnerId: fixture.partner.id,
      partnerAssetId: fixture.asset.id,
      partnerClientId: fixture.client.id,
      exchangeType: PartnerExchangeType.CHARGE,
      amount,
      status: PartnerExchangeStatus.PARTNER_PROCESSING,
      externalResultStatus: PartnerExternalResultStatus.SUCCEEDED,
      externalResultAt: now,
      partnerTransactionId,
      requestedAt: now,
      assetLockedAt: now,
    }),
  );

  const exchangeLot = await ds.getRepository(PartnerExchangeCoinLotEntity).save(
    ds.getRepository(PartnerExchangeCoinLotEntity).create({
      partnerExchangeId: exchange.id,
      coinLotId: userLot.id,
      lockedAmount: amount,
      remainingLockedAmount: amount,
    }),
  );

  const intent = await ds.getRepository(PartnerPaymentIntentEntity).save(
    ds.getRepository(PartnerPaymentIntentEntity).create({
      partnerId: fixture.partner.id,
      partnerClientId: fixture.client.id,
      externalOrderId: `ord-charge-${randomUUID().slice(0, 8)}`,
      exchangeType: PartnerExchangeType.CHARGE,
      partnerUserKey: fixture.partnerUserKey,
      amount,
      feeAmount: '0',
      feePolicyId: feePolicy.id,
      totalDebit: amount,
      amountLockedAt: now,
      assetCode: fixture.asset.assetCode,
      returnOrigin: 'http://localhost:3999',
      status: PartnerPaymentIntentStatus.PAYMENT_PROCESSING,
      expiresAt: new Date(now.getTime() + 10 * 60 * 1000),
      authorizedUserId: fixture.user.id,
      partnerExchangeId: exchange.id,
      authorizedAt: now,
      completedAt: null,
      failedAt: null,
      cancelledAt: null,
      failureCode: null,
      failureMessage: null,
      metadata: null,
    }),
  );

  return {
    fixture,
    exchange,
    intent,
    feePolicy,
    userWallet,
    userLot,
    exchangeLot,
    amount,
    partnerTransactionId,
  };
}
