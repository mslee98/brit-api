import { HttpException } from '@nestjs/common';
import { DataSource, QueryFailedError } from 'typeorm';

import { CoinLedgerEntryType } from '../../../src/modules/coins/domain/enums/coin-ledger-entry-type.enum';
import { CoinLedgerEntryEntity } from '../../../src/modules/coins/infrastructure/entities/coin-ledger-entry.entity';
import { UserCoinWalletEntity } from '../../../src/modules/coins/infrastructure/entities/user-coin-wallet.entity';
import { PartnerCoinLedgerEntryType } from '../../../src/modules/partners/domain/enums/partner-coin-ledger-entry-type.enum';
import { PartnerExchangeStatus } from '../../../src/modules/partners/domain/enums/partner-exchange-status.enum';
import { PartnerPaymentIntentStatus } from '../../../src/modules/partners/domain/enums/partner-payment-intent-status.enum';
import { PartnerCoinLedgerEntryEntity } from '../../../src/modules/partners/infrastructure/entities/partner-coin-ledger-entry.entity';
import { PartnerCoinWalletEntity } from '../../../src/modules/partners/infrastructure/entities/partner-coin-wallet.entity';
import { PartnerExchangeCoinLotEntity } from '../../../src/modules/partners/infrastructure/entities/partner-exchange-coin-lot.entity';
import { PartnerExchangeEntity } from '../../../src/modules/partners/infrastructure/entities/partner-exchange.entity';
import { PartnerPaymentIntentEntity } from '../../../src/modules/partners/infrastructure/entities/partner-payment-intent.entity';

export function getHttpExceptionCode(error: unknown): string | undefined {
  if (!(error instanceof HttpException)) return undefined;
  const body = error.getResponse();
  if (typeof body === 'object' && body !== null && 'code' in body) {
    return String((body as { code: unknown }).code);
  }
  return undefined;
}

export function expectPostgresUniqueViolation(error: unknown): void {
  expect(error).toBeInstanceOf(QueryFailedError);
  const driver = (error as QueryFailedError).driverError as {
    code?: string;
  };
  expect(driver?.code).toBe('23505');
}

export function expectCreditLimitExceeded(error: unknown): void {
  expect(getHttpExceptionCode(error)).toBe('PARTNER_CREDIT_LIMIT_EXCEEDED');
}

export function expectInjectedSettleFailure(error: unknown): void {
  expect(String(error)).toMatch(/brit_int_injected_settle_failure/);
}

/** settle 실패 직후: FAILED로 닫히지 않고 예약/잠금이 유지된다. */
export async function assertRedeemSettleRolledBack(
  ds: DataSource,
  params: {
    exchangeId: string;
    partnerId: string;
    userId: string;
    amount: string;
  },
): Promise<void> {
  const exchange = await ds.getRepository(PartnerExchangeEntity).findOneOrFail({
    where: { id: params.exchangeId },
  });
  expect(exchange.status).not.toBe(PartnerExchangeStatus.FAILED_CONFIRMED);
  expect(exchange.status).not.toBe(PartnerExchangeStatus.COMPLETED);
  expect(exchange.status).toBe(PartnerExchangeStatus.PARTNER_PROCESSING);

  const intent = await ds.getRepository(PartnerPaymentIntentEntity).findOneOrFail({
    where: { partnerExchangeId: params.exchangeId },
  });
  expect(intent.status).not.toBe(PartnerPaymentIntentStatus.FAILED);
  expect(intent.status).toBe(PartnerPaymentIntentStatus.PAYMENT_PROCESSING);

  const partnerWallet = await ds
    .getRepository(PartnerCoinWalletEntity)
    .findOneOrFail({ where: { partnerId: params.partnerId } });
  expect(partnerWallet.lockedBalance).toBe(params.amount);

  const consume = await ds.getRepository(PartnerCoinLedgerEntryEntity).findOne({
    where: {
      partnerId: params.partnerId,
      referenceId: params.exchangeId,
      entryType: PartnerCoinLedgerEntryType.REDEEM_RESERVE_CONSUME,
    },
  });
  expect(consume).toBeNull();

  const credit = await ds.getRepository(CoinLedgerEntryEntity).findOne({
    where: {
      userId: params.userId,
      referenceId: params.exchangeId,
      entryType: CoinLedgerEntryType.PARTNER_REDEEM_CREDIT,
    },
  });
  expect(credit).toBeNull();
}

export async function assertRedeemSettleCompleted(
  ds: DataSource,
  params: {
    exchangeId: string;
    partnerId: string;
    userId: string;
    amount: string;
  },
): Promise<void> {
  const exchange = await ds.getRepository(PartnerExchangeEntity).findOneOrFail({
    where: { id: params.exchangeId },
  });
  expect(exchange.status).toBe(PartnerExchangeStatus.COMPLETED);

  const intent = await ds.getRepository(PartnerPaymentIntentEntity).findOneOrFail({
    where: { partnerExchangeId: params.exchangeId },
  });
  expect(intent.status).toBe(PartnerPaymentIntentStatus.COMPLETED);

  const partnerWallet = await ds
    .getRepository(PartnerCoinWalletEntity)
    .findOneOrFail({ where: { partnerId: params.partnerId } });
  expect(partnerWallet.lockedBalance).toBe('0');

  const userWallet = await ds.getRepository(UserCoinWalletEntity).findOneOrFail({
    where: { userId: params.userId },
  });
  expect(userWallet.sellableBalance).toBe(params.amount);

  const consume = await ds.getRepository(PartnerCoinLedgerEntryEntity).findOne({
    where: {
      partnerId: params.partnerId,
      referenceId: params.exchangeId,
      entryType: PartnerCoinLedgerEntryType.REDEEM_RESERVE_CONSUME,
    },
  });
  expect(consume).not.toBeNull();
}

export async function assertChargeSettleRolledBack(
  ds: DataSource,
  params: {
    exchangeId: string;
    userId: string;
    amount: string;
  },
): Promise<void> {
  const exchange = await ds.getRepository(PartnerExchangeEntity).findOneOrFail({
    where: { id: params.exchangeId },
  });
  expect(exchange.status).not.toBe(PartnerExchangeStatus.FAILED_CONFIRMED);
  expect(exchange.status).not.toBe(PartnerExchangeStatus.COMPLETED);
  expect(exchange.status).toBe(PartnerExchangeStatus.PARTNER_PROCESSING);

  const userWallet = await ds.getRepository(UserCoinWalletEntity).findOneOrFail({
    where: { userId: params.userId },
  });
  expect(userWallet.lockedNonSellableBalance).toBe(params.amount);

  const lot = await ds.getRepository(PartnerExchangeCoinLotEntity).findOneOrFail({
    where: { partnerExchangeId: params.exchangeId },
  });
  expect(lot.remainingLockedAmount).toBe(params.amount);

  const debit = await ds.getRepository(CoinLedgerEntryEntity).findOne({
    where: {
      userId: params.userId,
      referenceId: params.exchangeId,
      entryType: CoinLedgerEntryType.PARTNER_CHARGE_DEBIT,
    },
  });
  expect(debit).toBeNull();
}

export async function assertChargeSettleCompleted(
  ds: DataSource,
  params: {
    exchangeId: string;
    partnerId: string;
    userId: string;
    amount: string;
  },
): Promise<void> {
  const exchange = await ds.getRepository(PartnerExchangeEntity).findOneOrFail({
    where: { id: params.exchangeId },
  });
  expect(exchange.status).toBe(PartnerExchangeStatus.COMPLETED);

  const userWallet = await ds.getRepository(UserCoinWalletEntity).findOneOrFail({
    where: { userId: params.userId },
  });
  expect(userWallet.lockedNonSellableBalance).toBe('0');

  const lot = await ds.getRepository(PartnerExchangeCoinLotEntity).findOneOrFail({
    where: { partnerExchangeId: params.exchangeId },
  });
  expect(lot.remainingLockedAmount).toBe('0');

  const partnerWallet = await ds
    .getRepository(PartnerCoinWalletEntity)
    .findOneOrFail({ where: { partnerId: params.partnerId } });
  expect(partnerWallet.availableBalance).toBe(params.amount);
}
