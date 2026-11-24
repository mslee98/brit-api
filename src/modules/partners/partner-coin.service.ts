import { Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { randomUUID } from 'crypto';

import { addAmount, subAmount } from '../coins/utils/coin-amount.util';
import { PartnerCoinLedgerEntryType } from './domain/enums/partner-coin-ledger-entry-type.enum';
import { PartnerCoinWalletStatus } from './domain/enums/partner-coin-wallet-status.enum';
import { PartnerDomainException } from './exceptions/partner.exceptions';
import { PartnerCoinLedgerEntryEntity } from './infrastructure/entities/partner-coin-ledger-entry.entity';
import { PartnerCoinWalletEntity } from './infrastructure/entities/partner-coin-wallet.entity';

type PartnerCoinMutationParams = {
  partnerId: string;
  amount: string;
  entryType: PartnerCoinLedgerEntryType;
  referenceType: string;
  referenceId: string | null;
  description?: string | null;
  transactionId?: string;
  sequenceNo?: number;
};

export type PartnerWalletSummary = {
  availableBalance: string;
  lockedBalance: string;
  creditLimit: string;
  /** available + creditLimit - locked (추가 REDEEM 가능 여력) */
  remainingCredit: string;
};

/**
 * 업체 Coin Wallet/Ledger.
 * available_balance는 REDEEM으로 -credit_limit까지 음수 허용.
 * locked_balance는 REDEEM 환전 여력 예약(≠ 사용자 MS 잠금).
 *
 * redeemable = available + credit_limit - locked
 */
@Injectable()
export class PartnerCoinService {
  async getWalletSummary(
    manager: EntityManager,
    partnerId: string,
  ): Promise<PartnerWalletSummary> {
    const wallet = await manager
      .getRepository(PartnerCoinWalletEntity)
      .findOne({ where: { partnerId } });
    return this.toSummary(
      wallet?.availableBalance ?? '0',
      wallet?.lockedBalance ?? '0',
      wallet?.creditLimit ?? '0',
    );
  }

  async updateCreditLimit(
    manager: EntityManager,
    partnerId: string,
    creditLimit: string,
  ): Promise<PartnerWalletSummary> {
    if (!/^(0|[1-9]\d*)$/.test(creditLimit)) {
      throw PartnerDomainException.invalidCreditLimit();
    }
    const wallet = await this.ensureWallet(manager, partnerId, {
      allowSuspended: true,
    });
    if (BigInt(wallet.availableBalance) < -BigInt(creditLimit)) {
      throw PartnerDomainException.creditLimitExceeded();
    }
    // 진행 중 예약이 새 한도 여력을 깨면 거절
    const nextRedeemable = this.redeemable(
      wallet.availableBalance,
      creditLimit,
      wallet.lockedBalance,
    );
    if (BigInt(nextRedeemable) < 0n) {
      throw PartnerDomainException.creditLimitExceeded();
    }
    wallet.creditLimit = creditLimit;
    await manager.getRepository(PartnerCoinWalletEntity).save(wallet);
    return this.toSummary(
      wallet.availableBalance,
      wallet.lockedBalance,
      wallet.creditLimit,
    );
  }

  async ensureWallet(
    manager: EntityManager,
    partnerId: string,
    options: { allowSuspended?: boolean } = {},
  ): Promise<PartnerCoinWalletEntity> {
    const repo = manager.getRepository(PartnerCoinWalletEntity);
    let wallet = await repo.findOne({
      where: { partnerId },
      lock: { mode: 'pessimistic_write' },
    });
    if (!wallet) {
      wallet = await repo.save(
        repo.create({
          partnerId,
          availableBalance: '0',
          lockedBalance: '0',
          creditLimit: '0',
          status: PartnerCoinWalletStatus.ACTIVE,
        }),
      );
      wallet = await repo.findOneOrFail({
        where: { partnerId },
        lock: { mode: 'pessimistic_write' },
      });
    }
    if (
      !options.allowSuspended &&
      wallet.status !== PartnerCoinWalletStatus.ACTIVE
    ) {
      throw PartnerDomainException.partnerWalletSuspended();
    }
    return wallet;
  }

  /** CHARGE 완료: 업체 available +amount */
  async creditAvailable(
    manager: EntityManager,
    params: PartnerCoinMutationParams,
  ): Promise<void> {
    this.assertPositive(params.amount);
    const wallet = await this.ensureWallet(manager, params.partnerId);
    wallet.availableBalance = addAmount(wallet.availableBalance, params.amount);
    await manager.getRepository(PartnerCoinWalletEntity).save(wallet);
    await this.insertLedger(manager, {
      ...params,
      availableDelta: params.amount,
      lockedDelta: '0',
    });
  }

  /**
   * 동기/레거시 REDEEM: available -amount.
   * 여력 검사에 locked를 포함한다 (redeemable >= amount).
   */
  async debitAvailable(
    manager: EntityManager,
    params: PartnerCoinMutationParams,
  ): Promise<void> {
    this.assertPositive(params.amount);
    const wallet = await this.ensureWallet(manager, params.partnerId);
    this.assertRedeemable(wallet, params.amount);
    const nextBalance = subAmount(wallet.availableBalance, params.amount);
    if (BigInt(nextBalance) < -BigInt(wallet.creditLimit ?? '0')) {
      throw PartnerDomainException.creditLimitExceeded();
    }
    wallet.availableBalance = nextBalance;
    await manager.getRepository(PartnerCoinWalletEntity).save(wallet);
    await this.insertLedger(manager, {
      ...params,
      availableDelta: `-${params.amount}`,
      lockedDelta: '0',
    });
  }

  /** B5 hold: 환전 여력 예약 (locked+) */
  async reserve(
    manager: EntityManager,
    params: PartnerCoinMutationParams,
  ): Promise<void> {
    this.assertPositive(params.amount);
    const wallet = await this.ensureWallet(manager, params.partnerId);
    this.assertRedeemable(wallet, params.amount);
    wallet.lockedBalance = addAmount(wallet.lockedBalance, params.amount);
    await manager.getRepository(PartnerCoinWalletEntity).save(wallet);
    await this.insertLedger(manager, {
      ...params,
      entryType: PartnerCoinLedgerEntryType.REDEEM_RESERVE,
      availableDelta: '0',
      lockedDelta: params.amount,
    });
  }

  /** B5 abort / FAILED 확정: 예약 해제 (locked-) */
  async releaseReserve(
    manager: EntityManager,
    params: PartnerCoinMutationParams,
  ): Promise<void> {
    this.assertPositive(params.amount);
    const wallet = await this.ensureWallet(manager, params.partnerId);
    if (BigInt(wallet.lockedBalance) < BigInt(params.amount)) {
      throw PartnerDomainException.creditLimitExceeded();
    }
    wallet.lockedBalance = subAmount(wallet.lockedBalance, params.amount);
    await manager.getRepository(PartnerCoinWalletEntity).save(wallet);
    await this.insertLedger(manager, {
      ...params,
      entryType: PartnerCoinLedgerEntryType.REDEEM_RESERVE_RELEASE,
      availableDelta: '0',
      lockedDelta: `-${params.amount}`,
    });
  }

  /** B5 settle SUCCEEDED: available- · locked- */
  async consumeReserve(
    manager: EntityManager,
    params: PartnerCoinMutationParams,
  ): Promise<void> {
    this.assertPositive(params.amount);
    const wallet = await this.ensureWallet(manager, params.partnerId);
    if (BigInt(wallet.lockedBalance) < BigInt(params.amount)) {
      throw PartnerDomainException.creditLimitExceeded();
    }
    const nextAvailable = subAmount(wallet.availableBalance, params.amount);
    if (BigInt(nextAvailable) < -BigInt(wallet.creditLimit ?? '0')) {
      throw PartnerDomainException.creditLimitExceeded();
    }
    wallet.availableBalance = nextAvailable;
    wallet.lockedBalance = subAmount(wallet.lockedBalance, params.amount);
    await manager.getRepository(PartnerCoinWalletEntity).save(wallet);
    await this.insertLedger(manager, {
      ...params,
      entryType: PartnerCoinLedgerEntryType.REDEEM_RESERVE_CONSUME,
      availableDelta: `-${params.amount}`,
      lockedDelta: `-${params.amount}`,
    });
  }

  private assertRedeemable(
    wallet: PartnerCoinWalletEntity,
    amount: string,
  ): void {
    const redeemable = this.redeemable(
      wallet.availableBalance,
      wallet.creditLimit ?? '0',
      wallet.lockedBalance,
    );
    if (BigInt(redeemable) < BigInt(amount)) {
      throw PartnerDomainException.creditLimitExceeded();
    }
  }

  private redeemable(
    availableBalance: string,
    creditLimit: string,
    lockedBalance: string,
  ): string {
    return subAmount(addAmount(availableBalance, creditLimit), lockedBalance);
  }

  private async insertLedger(
    manager: EntityManager,
    params: PartnerCoinMutationParams & {
      availableDelta: string;
      lockedDelta: string;
    },
  ): Promise<void> {
    const repo = manager.getRepository(PartnerCoinLedgerEntryEntity);
    await repo.save(
      repo.create({
        transactionId: params.transactionId ?? randomUUID(),
        sequenceNo: params.sequenceNo ?? 1,
        partnerId: params.partnerId,
        entryType: params.entryType,
        availableDelta: params.availableDelta,
        lockedDelta: params.lockedDelta,
        referenceType: params.referenceType,
        referenceId: params.referenceId,
        description: params.description ?? null,
      }),
    );
  }

  private toSummary(
    availableBalance: string,
    lockedBalance: string,
    creditLimit: string,
  ): PartnerWalletSummary {
    return {
      availableBalance,
      lockedBalance,
      creditLimit,
      remainingCredit: this.redeemable(
        availableBalance,
        creditLimit,
        lockedBalance,
      ),
    };
  }

  private assertPositive(amount: string): void {
    if (!/^[1-9]\d*$/.test(amount)) {
      throw PartnerDomainException.invalidExchangeAmount();
    }
  }
}
