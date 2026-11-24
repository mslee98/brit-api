import { HttpException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { CoinService } from '../coins/coin.service';
import { UserStatus } from '../users/domain/enums/user-status.enum';
import { UserService } from '../users/user.service';
import { PartnerClientEnvironment } from './domain/enums/partner-client-environment.enum';
import { PartnerClientScopeCode } from './domain/enums/partner-client-scope-code.enum';
import { PartnerExchangeType } from './domain/enums/partner-exchange-type.enum';
import { PartnerFeeTarget } from './domain/enums/partner-fee-target.enum';
import { PartnerPaymentIntentStatus } from './domain/enums/partner-payment-intent-status.enum';
import { PartnerStatus } from './domain/enums/partner-status.enum';
import { UserPartnerLinkStatus } from './domain/enums/user-partner-link-status.enum';
import {
  AuthorizePartnerPaymentIntentDto,
  CreatePartnerPaymentIntentDto,
  EmbedPaymentIntentDto,
  EmbedPaymentIntentStatusDto,
  LockPartnerPaymentIntentAmountDto,
  PartnerPaymentIntentCreatedDto,
  PartnerPaymentIntentViewDto,
} from './dto/partner-payment-intent.dto';
import { PartnerDomainException } from './exceptions/partner.exceptions';
import { PartnerAssetEntity } from './infrastructure/entities/partner-asset.entity';
import { PartnerClientOriginEntity } from './infrastructure/entities/partner-client-origin.entity';
import { PartnerClientScopeEntity } from './infrastructure/entities/partner-client-scope.entity';
import { PartnerClientEntity } from './infrastructure/entities/partner-client.entity';
import { PartnerPaymentIntentEntity } from './infrastructure/entities/partner-payment-intent.entity';
import { PartnerEntity } from './infrastructure/entities/partner.entity';
import { UserPartnerLinkEntity } from './infrastructure/entities/user-partner-link.entity';
import { PartnerExchangeService } from './partner-exchange.service';
import { PartnerFeePoliciesService } from './partner-fee-policies.service';
import { calculateTotalFee } from './utils/partner-fee.util';
import { maskPartnerUserKey } from './utils/mask-partner-user-key';

/** Intent 유효 시간 — merchant.md §7.4 예시(10분) */
const INTENT_TTL_MS = 10 * 60 * 1000;
const DEFAULT_EMBED_BASE_URL = 'http://localhost:5173';

@Injectable()
export class PartnerPaymentIntentsService {
  constructor(
    @InjectRepository(PartnerPaymentIntentEntity)
    private readonly intentRepository: Repository<PartnerPaymentIntentEntity>,
    @InjectRepository(PartnerClientOriginEntity)
    private readonly originRepository: Repository<PartnerClientOriginEntity>,
    @InjectRepository(PartnerClientScopeEntity)
    private readonly scopeRepository: Repository<PartnerClientScopeEntity>,
    @InjectRepository(PartnerEntity)
    private readonly partnerRepository: Repository<PartnerEntity>,
    @InjectRepository(PartnerAssetEntity)
    private readonly assetRepository: Repository<PartnerAssetEntity>,
    @InjectRepository(UserPartnerLinkEntity)
    private readonly linkRepository: Repository<UserPartnerLinkEntity>,
    @InjectRepository(PartnerClientEntity)
    private readonly clientRepository: Repository<PartnerClientEntity>,
    private readonly partnerExchangeService: PartnerExchangeService,
    private readonly partnerFeePoliciesService: PartnerFeePoliciesService,
    private readonly userService: UserService,
    private readonly coinService: CoinService,
    private readonly configService: ConfigService,
  ) {}

  async create(
    partnerId: string,
    partnerClientId: string,
    dto: CreatePartnerPaymentIntentDto,
  ): Promise<PartnerPaymentIntentCreatedDto> {
    await this.requireActivePartner(partnerId);

    const exchangeType = dto.exchangeType ?? PartnerExchangeType.CHARGE;
    const requiredScope =
      exchangeType === PartnerExchangeType.REDEEM
        ? PartnerClientScopeCode.EXCHANGE_REDEEM
        : PartnerClientScopeCode.EXCHANGE_CHARGE;
    await this.requireClientScope(partnerClientId, requiredScope);
    if (exchangeType === PartnerExchangeType.REDEEM) {
      await this.assertRedeemStartEnabled(partnerClientId);
    }

    const returnOrigin = normalizeOrigin(dto.returnOrigin);
    if (!returnOrigin) {
      throw PartnerDomainException.linkOriginNotAllowed();
    }
    const registered = await this.originRepository.find({
      where: { partnerClientId },
    });
    if (!registered.some((o) => normalizeOrigin(o.origin) === returnOrigin)) {
      throw PartnerDomainException.linkOriginNotAllowed();
    }

    const partnerUserKey = dto.partnerUserKey.trim();
    const amount = dto.amount?.trim() || null;
    const externalOrderId = dto.externalOrderId.trim();
    const assetCode = dto.assetCode?.trim().toUpperCase() || null;

    if (exchangeType === PartnerExchangeType.REDEEM && amount == null) {
      throw PartnerDomainException.paymentIntentAmountRequired();
    }

    await this.resolveAsset(partnerId, assetCode ?? undefined);

    const feeTarget =
      exchangeType === PartnerExchangeType.REDEEM
        ? PartnerFeeTarget.REDEEM
        : PartnerFeeTarget.CHARGE;
    const feePolicy =
      await this.partnerFeePoliciesService.findApplicableActivePolicy(
        partnerId,
        feeTarget,
      );
    if (!feePolicy) {
      throw PartnerDomainException.feePolicyMissing();
    }

    let feeAmount: string | null = null;
    let feePolicyId: string | null = null;
    let totalDebit: string | null = null;
    let amountLockedAt: Date | null = null;

    if (amount) {
      const { totalFeeAmount } = calculateTotalFee({
        grossAmount: amount,
        feeRateBps: feePolicy.feeRateBps,
        fixedFeeAmount: feePolicy.fixedFeeAmount,
        roundingRule: feePolicy.roundingRule,
      });
      // 사용자 MS 차감/지급 원금은 amount. 수수료는 accrual 스냅샷.
      feeAmount = totalFeeAmount;
      feePolicyId = feePolicy.id;
      totalDebit = amount;
      amountLockedAt = new Date();
    }

    const existing = await this.intentRepository.findOne({
      where: { partnerId, externalOrderId },
    });
    if (existing) {
      if (
        existing.exchangeType !== exchangeType ||
        existing.partnerUserKey !== partnerUserKey ||
        (existing.amount ?? null) !== amount ||
        (existing.assetCode ?? null) !== assetCode
      ) {
        throw PartnerDomainException.paymentIntentConflict();
      }
      return this.toCreatedDto(existing);
    }

    const expiresAt = new Date(Date.now() + INTENT_TTL_MS);
    const intent = await this.intentRepository.save(
      this.intentRepository.create({
        partnerId,
        partnerClientId,
        externalOrderId,
        exchangeType,
        partnerUserKey,
        amount,
        feeAmount,
        feePolicyId,
        totalDebit,
        amountLockedAt,
        assetCode,
        returnOrigin,
        status: PartnerPaymentIntentStatus.CREATED,
        expiresAt,
        metadata: dto.metadata ?? null,
      }),
    );

    return this.toCreatedDto(intent);
  }

  /**
   * D26 — Embed에서 충전 금액 확정.
   * 동일 금액 재호출은 멱등. 다른 금액이면 AMOUNT_LOCKED.
   * 경합은 amount IS NULL 조건부 UPDATE로 한 번만 성공.
   */
  async lockAmount(
    intentId: string,
    userId: string,
    dto: LockPartnerPaymentIntentAmountDto,
  ): Promise<EmbedPaymentIntentDto> {
    const intent = await this.requireIntent(intentId);
    await this.expireIfNeeded(intent);
    this.assertIntentCreatedForMutation(intent);

    if (intent.exchangeType === PartnerExchangeType.REDEEM) {
      // REDEEM 금액은 create 시 확정 — Embed에서 변경 불가
      throw PartnerDomainException.paymentIntentAmountAlreadyLocked();
    }

    const amount = dto.amount.trim();
    if (intent.amountLockedAt && intent.amount != null) {
      if (intent.amount !== amount) {
        throw PartnerDomainException.paymentIntentAmountAlreadyLocked();
      }
      return this.getForEmbed(intentId, userId);
    }

    const link = await this.linkRepository.findOne({
      where: {
        partnerId: intent.partnerId,
        partnerUserKey: intent.partnerUserKey,
        status: UserPartnerLinkStatus.ACTIVE,
      },
    });
    if (!link) {
      throw PartnerDomainException.paymentIntentNotLinked();
    }
    if (link.userId !== userId) {
      throw PartnerDomainException.paymentIntentUserMismatch();
    }

    const user = await this.userService.findById(userId);
    if (!user || user.status !== UserStatus.ACTIVE) {
      throw PartnerDomainException.userNotActiveForExchange();
    }

    const wallet = await this.coinService.getWallet(userId);
    if (BigInt(wallet.nonSellableBalance) < BigInt(amount)) {
      throw PartnerDomainException.paymentIntentInsufficientBalance();
    }

    const feePolicy =
      await this.partnerFeePoliciesService.findApplicableActivePolicy(
        intent.partnerId,
        PartnerFeeTarget.CHARGE,
      );
    if (!feePolicy) {
      throw PartnerDomainException.feePolicyMissing();
    }
    const { totalFeeAmount } = calculateTotalFee({
      grossAmount: amount,
      feeRateBps: feePolicy.feeRateBps,
      fixedFeeAmount: feePolicy.fixedFeeAmount,
      roundingRule: feePolicy.roundingRule,
    });

    const lockedAt = new Date();
    const updateResult = await this.intentRepository
      .createQueryBuilder()
      .update(PartnerPaymentIntentEntity)
      .set({
        amount,
        feeAmount: totalFeeAmount,
        feePolicyId: feePolicy.id,
        totalDebit: amount,
        amountLockedAt: lockedAt,
      })
      .where('id = :id', { id: intentId })
      .andWhere('status = :status', {
        status: PartnerPaymentIntentStatus.CREATED,
      })
      .andWhere('amount IS NULL')
      .andWhere('amount_locked_at IS NULL')
      .execute();

    if (!updateResult.affected) {
      const fresh = await this.requireIntent(intentId);
      await this.expireIfNeeded(fresh);
      this.assertIntentCreatedForMutation(fresh);
      if (fresh.amount != null && fresh.amountLockedAt) {
        if (fresh.amount !== amount) {
          throw PartnerDomainException.paymentIntentAmountAlreadyLocked();
        }
        return this.getForEmbed(intentId, userId);
      }
      throw PartnerDomainException.paymentIntentNotAuthorizable();
    }

    return this.getForEmbed(intentId, userId);
  }

  async getForPartner(
    partnerId: string,
    intentId: string,
  ): Promise<PartnerPaymentIntentViewDto> {
    const intent = await this.intentRepository.findOne({
      where: { id: intentId, partnerId },
    });
    if (!intent) {
      throw PartnerDomainException.paymentIntentNotFound();
    }
    await this.expireIfNeeded(intent);
    return this.toPartnerView(intent);
  }

  async getForEmbed(
    intentId: string,
    userId: string,
  ): Promise<EmbedPaymentIntentDto> {
    const intent = await this.requireIntent(intentId);
    await this.expireIfNeeded(intent);

    const partner = await this.partnerRepository.findOne({
      where: { id: intent.partnerId },
    });
    if (!partner) {
      throw PartnerDomainException.notFound();
    }

    const link = await this.linkRepository.findOne({
      where: {
        partnerId: intent.partnerId,
        partnerUserKey: intent.partnerUserKey,
        status: UserPartnerLinkStatus.ACTIVE,
      },
    });

    const isRedeem =
      (intent.exchangeType ?? PartnerExchangeType.CHARGE) ===
      PartnerExchangeType.REDEEM;
    const verb = isRedeem ? '환전' : '충전';

    let canAuthorize = false;
    let blockReason: string | null = null;
    let nonSellableBalanceMs: string | null = null;
    let needsAmount = false;
    const amountUnlocked =
      intent.status === PartnerPaymentIntentStatus.CREATED &&
      (intent.amount == null || intent.amountLockedAt == null);

    if (intent.status === PartnerPaymentIntentStatus.COMPLETED) {
      blockReason = `이미 완료된 ${verb}이에요.`;
    } else if (
      intent.status === PartnerPaymentIntentStatus.PAYMENT_PROCESSING
    ) {
      blockReason = isRedeem
        ? '환전 결과를 확인하고 있어요.'
        : '포인트 지급 확인 중이에요.';
    } else if (intent.status === PartnerPaymentIntentStatus.CANCELLED) {
      blockReason = `취소된 ${verb} 요청이에요.`;
    } else if (intent.status === PartnerPaymentIntentStatus.EXPIRED) {
      blockReason = `${verb} 요청 시간이 지났어요.`;
    } else if (intent.status === PartnerPaymentIntentStatus.FAILED) {
      blockReason = intent.failureMessage ?? `${verb}에 실패했어요.`;
    } else if (!link) {
      blockReason = '먼저 업체와 BRIT 계정을 연결해 주세요.';
    } else if (link.userId !== userId) {
      blockReason =
        '이 BRIT 계정은 해당 업체 회원과 연결되어 있지 않아요. 연결한 계정으로 로그인해 주세요.';
    } else {
      const user = await this.userService.findById(userId);
      if (!user || user.status !== UserStatus.ACTIVE) {
        blockReason = `ACTIVE 사용자만 ${verb}할 수 있어요.`;
      } else if (
        isRedeem &&
        !(await this.isSandboxClient(intent.partnerClientId))
      ) {
        // 신규 REDEEM만 차단. PAYMENT_PROCESSING은 위 분기에서 복구 UX 유지.
        canAuthorize = false;
        blockReason =
          '이 연동 환경에서는 환전을 아직 사용할 수 없어요. Sandbox에서 검증해 주세요.';
      } else {
        try {
          const wallet = await this.coinService.getWallet(userId);
          nonSellableBalanceMs = wallet.nonSellableBalance;
        } catch {
          nonSellableBalanceMs = null;
        }

        if (amountUnlocked) {
          if (isRedeem) {
            // REDEEM 금액은 create 시 확정 — 금액 선택 UI로 보내지 않음
            canAuthorize = false;
            blockReason = '환전 금액이 확정되지 않았어요.';
          } else {
            needsAmount = true;
            canAuthorize = false;
            // Embed 금액 선택 UI로 안내 — block 화면이 아님
            blockReason = null;
          }
        } else if (intent.status === PartnerPaymentIntentStatus.CREATED) {
          canAuthorize = true;
          // REDEEM은 사용자 MS 차감 없음 — nonSellable로 막지 않음
          if (
            !isRedeem &&
            nonSellableBalanceMs != null &&
            intent.totalDebit != null &&
            BigInt(nonSellableBalanceMs) < BigInt(intent.totalDebit)
          ) {
            canAuthorize = false;
            blockReason = '충전 가능 잔액이 부족해요.';
          }
        }
      }
    }

    const productName =
      intent.metadata &&
      typeof intent.metadata.productName === 'string'
        ? intent.metadata.productName
        : null;

    return {
      intentId: intent.id,
      exchangeType: intent.exchangeType ?? PartnerExchangeType.CHARGE,
      partnerName: partner.name,
      partnerCode: partner.code,
      partnerUserKeyMasked: maskPartnerUserKey(intent.partnerUserKey),
      chargeAmountMs: intent.amount,
      feeAmountMs: intent.feeAmount,
      totalDebitMs: intent.totalDebit,
      assetCode: intent.assetCode,
      nonSellableBalanceMs,
      needsAmount,
      status: intent.status,
      returnOrigin: intent.returnOrigin,
      expiresAt: intent.expiresAt.toISOString(),
      productName,
      canAuthorize,
      blockReason,
    };
  }

  async authorize(
    intentId: string,
    userId: string,
    dto: AuthorizePartnerPaymentIntentDto,
  ): Promise<EmbedPaymentIntentStatusDto> {
    const intent = await this.requireIntent(intentId);
    await this.expireIfNeeded(intent);

    if (
      intent.status === PartnerPaymentIntentStatus.COMPLETED ||
      intent.status === PartnerPaymentIntentStatus.PAYMENT_PROCESSING
    ) {
      if (intent.authorizedUserId === userId) {
        return this.toEmbedStatus(intent);
      }
      throw PartnerDomainException.paymentIntentNotAuthorizable();
    }
    this.assertIntentCreatedForMutation(intent);
    if (intent.amount == null || intent.amountLockedAt == null) {
      throw PartnerDomainException.paymentIntentAmountRequired();
    }
    if (
      (intent.exchangeType ?? PartnerExchangeType.CHARGE) ===
      PartnerExchangeType.REDEEM
    ) {
      await this.assertRedeemStartEnabled(intent.partnerClientId);
    }

    const link = await this.linkRepository.findOne({
      where: {
        partnerId: intent.partnerId,
        partnerUserKey: intent.partnerUserKey,
        status: UserPartnerLinkStatus.ACTIVE,
      },
    });
    if (!link) {
      throw PartnerDomainException.paymentIntentNotLinked();
    }
    if (link.userId !== userId) {
      throw PartnerDomainException.paymentIntentUserMismatch();
    }

    const user = await this.userService.findById(userId);
    if (!user || user.status !== UserStatus.ACTIVE) {
      throw PartnerDomainException.userNotActiveForExchange();
    }

    await this.userService.verifyTransactionPin(userId, dto.pin);

    intent.status = PartnerPaymentIntentStatus.USER_AUTHORIZED;
    intent.authorizedUserId = userId;
    intent.authorizedAt = new Date();
    await this.intentRepository.save(intent);

    try {
      const holdDto = {
        idempotencyKey: `intent:${intent.id}`,
        partnerUserKey: intent.partnerUserKey,
        amount: intent.amount,
        assetCode: intent.assetCode ?? undefined,
        partnerTransactionId: intent.externalOrderId,
      };
      const exchange =
        intent.exchangeType === PartnerExchangeType.REDEEM
          ? await this.partnerExchangeService.beginRedeemHold(
              intent.partnerId,
              intent.partnerClientId,
              holdDto,
            )
          : await this.partnerExchangeService.beginChargeLock(
              intent.partnerId,
              intent.partnerClientId,
              holdDto,
            );

      intent.status = PartnerPaymentIntentStatus.PAYMENT_PROCESSING;
      intent.partnerExchangeId = exchange.id;
      intent.failureCode = null;
      intent.failureMessage = null;
      await this.intentRepository.save(intent);

      return this.toEmbedStatus(intent);
    } catch (error) {
      const { code, message } = extractFailure(error);
      intent.status = PartnerPaymentIntentStatus.FAILED;
      intent.failedAt = new Date();
      intent.failureCode = code;
      intent.failureMessage = message;
      await this.intentRepository.save(intent);
      throw error;
    }
  }

  async cancel(
    intentId: string,
    userId: string,
  ): Promise<EmbedPaymentIntentStatusDto> {
    const intent = await this.requireIntent(intentId);
    await this.expireIfNeeded(intent);

    if (intent.status === PartnerPaymentIntentStatus.CANCELLED) {
      return this.toEmbedStatus(intent);
    }
    this.assertIntentCreatedForMutation(intent);

    const link = await this.linkRepository.findOne({
      where: {
        partnerId: intent.partnerId,
        partnerUserKey: intent.partnerUserKey,
        status: UserPartnerLinkStatus.ACTIVE,
      },
    });
    // 연결이 없어도 본인 팝업에서 취소를 허용하려면 returnOrigin만으로 부족.
    // 로그인 사용자 + CREATED면 취소 가능. 링크 소유자면 더 확실.
    if (link && link.userId !== userId) {
      throw PartnerDomainException.paymentIntentUserMismatch();
    }

    intent.status = PartnerPaymentIntentStatus.CANCELLED;
    intent.cancelledAt = new Date();
    await this.intentRepository.save(intent);
    return this.toEmbedStatus(intent);
  }

  async statusForEmbed(
    intentId: string,
    userId: string,
  ): Promise<EmbedPaymentIntentStatusDto> {
    const intent = await this.requireIntent(intentId);
    await this.expireIfNeeded(intent);
    // 상태 조회는 링크 소유 또는 승인 사용자만
    if (intent.authorizedUserId && intent.authorizedUserId !== userId) {
      const link = await this.linkRepository.findOne({
        where: {
          partnerId: intent.partnerId,
          partnerUserKey: intent.partnerUserKey,
          status: UserPartnerLinkStatus.ACTIVE,
        },
      });
      if (!link || link.userId !== userId) {
        throw PartnerDomainException.paymentIntentNotFound();
      }
    }
    return this.toEmbedStatus(intent);
  }

  private async requireIntent(
    intentId: string,
  ): Promise<PartnerPaymentIntentEntity> {
    const intent = await this.intentRepository.findOne({
      where: { id: intentId },
    });
    if (!intent) {
      throw PartnerDomainException.paymentIntentNotFound();
    }
    return intent;
  }

  private async expireIfNeeded(
    intent: PartnerPaymentIntentEntity,
  ): Promise<void> {
    if (
      intent.status === PartnerPaymentIntentStatus.CREATED &&
      intent.expiresAt.getTime() <= Date.now()
    ) {
      intent.status = PartnerPaymentIntentStatus.EXPIRED;
      await this.intentRepository.save(intent);
    }
  }

  /** authorize/cancel: 만료는 EXPIRED, 그 외 비가역 상태는 NOT_AUTHORIZABLE */
  private assertIntentCreatedForMutation(
    intent: PartnerPaymentIntentEntity,
  ): void {
    if (intent.status === PartnerPaymentIntentStatus.CREATED) return;
    if (intent.status === PartnerPaymentIntentStatus.EXPIRED) {
      throw PartnerDomainException.paymentIntentExpired();
    }
    throw PartnerDomainException.paymentIntentNotAuthorizable();
  }

  private async requireActivePartner(partnerId: string): Promise<void> {
    const partner = await this.partnerRepository.findOne({
      where: { id: partnerId },
    });
    if (!partner) {
      throw PartnerDomainException.notFound();
    }
    if (partner.status !== PartnerStatus.ACTIVE) {
      throw PartnerDomainException.partnerNotActive();
    }
  }

  private async resolveAsset(
    partnerId: string,
    assetCode?: string,
  ): Promise<PartnerAssetEntity> {
    if (assetCode?.trim()) {
      const asset = await this.assetRepository.findOne({
        where: {
          partnerId,
          assetCode: assetCode.trim().toUpperCase(),
          isActive: true,
        },
      });
      if (!asset) {
        throw PartnerDomainException.assetNotFound();
      }
      return asset;
    }
    const asset = await this.assetRepository.findOne({
      where: { partnerId, isActive: true },
      order: { createdAt: 'ASC' },
    });
    if (!asset) {
      throw PartnerDomainException.assetNotFound();
    }
    return asset;
  }

  private async requireClientScope(
    partnerClientId: string,
    scope: PartnerClientScopeCode,
  ): Promise<void> {
    const row = await this.scopeRepository.findOne({
      where: { partnerClientId, scopeCode: scope },
    });
    if (!row) {
      throw PartnerDomainException.clientScopeDenied(scope);
    }
  }

  /** 신규 REDEEM 시작(create/authorize) — Sandbox만. 진행 중 복구는 Worker 경로. */
  private async assertRedeemStartEnabled(
    partnerClientId: string,
  ): Promise<void> {
    if (!(await this.isSandboxClient(partnerClientId))) {
      throw PartnerDomainException.redeemNotEnabled();
    }
  }

  private async isSandboxClient(partnerClientId: string): Promise<boolean> {
    const client = await this.clientRepository.findOne({
      where: { id: partnerClientId },
    });
    return client?.environment === PartnerClientEnvironment.SANDBOX;
  }

  private toCreatedDto(
    intent: PartnerPaymentIntentEntity,
  ): PartnerPaymentIntentCreatedDto {
    const expiresInSec = Math.max(
      0,
      Math.floor((intent.expiresAt.getTime() - Date.now()) / 1000),
    );
    return {
      intentId: intent.id,
      exchangeType: intent.exchangeType ?? PartnerExchangeType.CHARGE,
      payUrl: `${this.embedBaseUrl()}/embed-pay.html#intent=${intent.id}`,
      chargeAmountMs: intent.amount,
      feeAmountMs: intent.feeAmount,
      totalDebitMs: intent.totalDebit,
      status: intent.status,
      expiresAt: intent.expiresAt.toISOString(),
      expiresInSec,
    };
  }

  private toPartnerView(
    intent: PartnerPaymentIntentEntity,
  ): PartnerPaymentIntentViewDto {
    return {
      intentId: intent.id,
      exchangeType: intent.exchangeType ?? PartnerExchangeType.CHARGE,
      externalOrderId: intent.externalOrderId,
      partnerUserKey: intent.partnerUserKey,
      chargeAmountMs: intent.amount,
      feeAmountMs: intent.feeAmount,
      totalDebitMs: intent.totalDebit,
      assetCode: intent.assetCode,
      status: intent.status,
      expiresAt: intent.expiresAt.toISOString(),
      partnerExchangeId: intent.partnerExchangeId,
      failureCode: intent.failureCode,
      failureMessage: intent.failureMessage,
      completedAt: intent.completedAt?.toISOString() ?? null,
      createdAt: intent.createdAt.toISOString(),
    };
  }

  private toEmbedStatus(
    intent: PartnerPaymentIntentEntity,
  ): EmbedPaymentIntentStatusDto {
    return {
      intentId: intent.id,
      status: intent.status,
      returnOrigin: intent.returnOrigin,
      partnerExchangeId: intent.partnerExchangeId,
      failureCode: intent.failureCode,
      failureMessage: intent.failureMessage,
    };
  }

  private embedBaseUrl(): string {
    return (
      this.configService.get<string>('BRIT_EMBED_BASE_URL') ??
      DEFAULT_EMBED_BASE_URL
    ).replace(/\/$/, '');
  }
}

function normalizeOrigin(raw: string): string | null {
  try {
    const url = new URL(raw.trim());
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return url.origin;
  } catch {
    return null;
  }
}

function extractFailure(error: unknown): { code: string; message: string } {
  if (error instanceof HttpException) {
    const body = error.getResponse();
    if (typeof body === 'object' && body !== null) {
      const record = body as Record<string, unknown>;
      const code =
        typeof record.code === 'string' ? record.code : 'PARTNER_PAYMENT_FAILED';
      const message =
        typeof record.message === 'string' ? record.message : error.message;
      return { code, message };
    }
    return { code: 'PARTNER_PAYMENT_FAILED', message: error.message };
  }
  if (error instanceof Error) {
    return { code: 'PARTNER_PAYMENT_FAILED', message: error.message };
  }
  return { code: 'PARTNER_PAYMENT_FAILED', message: '충전에 실패했어요.' };
}
