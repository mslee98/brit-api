import {
  CanActivate,
  ExecutionContext,
  INestApplication,
  UnauthorizedException,
  ValidationPipe,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import * as bcrypt from 'bcrypt';
import { randomUUID } from 'crypto';
import { DataSource, EntityTarget, ObjectLiteral } from 'typeorm';

import { HttpExceptionFilter } from '../../../src/common/filters/http-exception.filter';
import { encryptAccountNumber } from '../../../src/common/utils/account-crypto.util';
import { AuditLogService } from '../../../src/modules/admins/audit-log.service';
import { AuthClientType } from '../../../src/modules/auth/domain/enums/auth-client-type.enum';
import { JwtAuthGuard } from '../../../src/modules/auth/guards/jwt-auth.guard';
import { CoinService } from '../../../src/modules/coins/coin.service';
import { CoinLotStatus } from '../../../src/modules/coins/domain/enums/coin-lot-status.enum';
import { CoinSourceType } from '../../../src/modules/coins/domain/enums/coin-source-type.enum';
import { CoinWalletStatus } from '../../../src/modules/coins/domain/enums/coin-wallet-status.enum';
import { CoinLedgerEntryEntity } from '../../../src/modules/coins/infrastructure/entities/coin-ledger-entry.entity';
import { CoinPurchaseEntity } from '../../../src/modules/coins/infrastructure/entities/coin-purchase.entity';
import { UserCoinLotEntity } from '../../../src/modules/coins/infrastructure/entities/user-coin-lot.entity';
import { UserCoinWalletEntity } from '../../../src/modules/coins/infrastructure/entities/user-coin-wallet.entity';
import { NotificationService } from '../../../src/modules/notifications/notification.service';
import { FeeRoundingRule } from '../../../src/modules/partners/domain/enums/fee-rounding-rule.enum';
import { FeeSettlementCycle } from '../../../src/modules/partners/domain/enums/fee-settlement-cycle.enum';
import { PartnerClientSecretStatus } from '../../../src/modules/partners/domain/enums/partner-client-secret-status.enum';
import { PartnerClientSecretType } from '../../../src/modules/partners/domain/enums/partner-client-secret-type.enum';
import { PartnerFeeTarget } from '../../../src/modules/partners/domain/enums/partner-fee-target.enum';
import { EmbedPaymentIntentsController } from '../../../src/modules/partners/embed-payment-intents.controller';
import { PartnerClientAuthGuard } from '../../../src/modules/partners/guards/partner-client-auth.guard';
import { PartnerAssetEntity } from '../../../src/modules/partners/infrastructure/entities/partner-asset.entity';
import { PartnerClientOriginEntity } from '../../../src/modules/partners/infrastructure/entities/partner-client-origin.entity';
import { PartnerClientScopeEntity } from '../../../src/modules/partners/infrastructure/entities/partner-client-scope.entity';
import { PartnerClientSecretEntity } from '../../../src/modules/partners/infrastructure/entities/partner-client-secret.entity';
import { PartnerClientEntity } from '../../../src/modules/partners/infrastructure/entities/partner-client.entity';
import { PartnerExchangeAttemptEntity } from '../../../src/modules/partners/infrastructure/entities/partner-exchange-attempt.entity';
import { PartnerExchangeJobEntity } from '../../../src/modules/partners/infrastructure/entities/partner-exchange-job.entity';
import { PartnerExchangeEntity } from '../../../src/modules/partners/infrastructure/entities/partner-exchange.entity';
import { PartnerFeePolicyEntity } from '../../../src/modules/partners/infrastructure/entities/partner-fee-policy.entity';
import { PartnerPaymentIntentEntity } from '../../../src/modules/partners/infrastructure/entities/partner-payment-intent.entity';
import { PartnerWebhookDeliveryEntity } from '../../../src/modules/partners/infrastructure/entities/partner-webhook-delivery.entity';
import { PartnerEntity } from '../../../src/modules/partners/infrastructure/entities/partner.entity';
import { UserPartnerLinkEntity } from '../../../src/modules/partners/infrastructure/entities/user-partner-link.entity';
import { PartnerChargeSettlementService } from '../../../src/modules/partners/partner-charge-settlement.service';
import { PartnerCoinService } from '../../../src/modules/partners/partner-coin.service';
import { PartnerExchangeJobsService } from '../../../src/modules/partners/partner-exchange-jobs.service';
import { PartnerExchangeJobsWorker } from '../../../src/modules/partners/partner-exchange-jobs.worker';
import { PartnerExchangeService } from '../../../src/modules/partners/partner-exchange.service';
import { PartnerFeePoliciesService } from '../../../src/modules/partners/partner-fee-policies.service';
import { PartnerOperationsClient } from '../../../src/modules/partners/partner-operations.client';
import { PartnerOperationsService } from '../../../src/modules/partners/partner-operations.service';
import { PartnerPaymentIntentsController } from '../../../src/modules/partners/partner-payment-intents.controller';
import { PartnerPaymentIntentsService } from '../../../src/modules/partners/partner-payment-intents.service';
import { PartnerWebhookDeliveriesService } from '../../../src/modules/partners/partner-webhook-deliveries.service';
import { PartnerWebhookDeliveryWorker } from '../../../src/modules/partners/partner-webhook-delivery.worker';
import { UserRole } from '../../../src/modules/users/domain/enums/user-role.enum';
import { UserEntity } from '../../../src/modules/users/infrastructure/entities/user.entity';
import { UserService } from '../../../src/modules/users/user.service';
import { FakePartnerServer } from './fake-partner-server';
import { RedeemFixture, seedRedeemFixture } from './fixtures';

const SANDBOX_ENCRYPTION_KEY = 'brit-int-account-encryption-key';
/** Embed 사용자 대역: JWT 대신 이 헤더의 userId로 로그인한 것으로 본다. */
export const SANDBOX_USER_HEADER = 'x-int-user-id';
/** 테스트 사용자의 거래 PIN. 다르면 승인이 거절된다. */
export const SANDBOX_PIN = '246810';
export const SANDBOX_RETURN_ORIGIN = 'http://localhost:5176';

/** JWT·세션 검증 대신 헤더로 사용자를 정한다 (Embed 팝업 로그인 대역). */
class HeaderUserGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<{
      headers: Record<string, string | undefined>;
      user?: unknown;
    }>();
    const userId = request.headers[SANDBOX_USER_HEADER];
    if (!userId) {
      throw new UnauthorizedException();
    }
    request.user = {
      userId,
      sessionId: randomUUID(),
      role: UserRole.USER,
      tokenType: 'access',
      clientType: AuthClientType.USER,
    };
    return true;
  }
}

export type SandboxE2eApp = {
  app: INestApplication;
  jobsWorker: PartnerExchangeJobsWorker;
  webhookWorker: PartnerWebhookDeliveryWorker;
  notifyReconRequired: jest.Mock;
};

/**
 * TQ-5: 업체 API · Embed API 컨트롤러를 실제 HTTP로 띄운다.
 * 인증(Client Secret)·서비스·워커·Operations HTTP 클라이언트는 전부 실제 코드다.
 * 바꾼 것은 사용자 로그인(JWT → 헤더)·PIN 검증·알림뿐이다.
 */
export async function createSandboxE2eApp(
  ds: DataSource,
): Promise<SandboxE2eApp> {
  const repoProvider = <T extends ObjectLiteral>(entity: EntityTarget<T>) => ({
    provide: getRepositoryToken(entity as never),
    useValue: ds.getRepository(entity),
  });

  const userService = {
    findById: (id: string) =>
      ds.getRepository(UserEntity).findOne({ where: { id } }),
    verifyTransactionPin: (_userId: string, pin: string) => {
      if (pin !== SANDBOX_PIN) {
        return Promise.reject(new UnauthorizedException('PIN mismatch'));
      }
      return Promise.resolve();
    },
    findActiveAdminUserIds: () => Promise.resolve([]),
  };
  const notifyReconRequired = jest.fn().mockResolvedValue(undefined);

  const module = await Test.createTestingModule({
    controllers: [
      PartnerPaymentIntentsController,
      EmbedPaymentIntentsController,
    ],
    providers: [
      PartnerClientAuthGuard,
      PartnerPaymentIntentsService,
      PartnerExchangeService,
      PartnerCoinService,
      PartnerExchangeJobsService,
      PartnerChargeSettlementService,
      PartnerFeePoliciesService,
      PartnerWebhookDeliveriesService,
      PartnerOperationsService,
      PartnerOperationsClient,
      PartnerExchangeJobsWorker,
      PartnerWebhookDeliveryWorker,
      CoinService,
      { provide: UserService, useValue: userService },
      { provide: AuditLogService, useValue: { record: jest.fn() } },
      {
        provide: NotificationService,
        useValue: { notifyPartnerReconRequired: notifyReconRequired },
      },
      {
        provide: ConfigService,
        useValue: {
          get: () => undefined,
          getOrThrow: (key: string) => {
            if (key === 'ACCOUNT_ENCRYPTION_KEY') return SANDBOX_ENCRYPTION_KEY;
            throw new Error(`unexpected config ${key}`);
          },
        },
      },
      { provide: DataSource, useValue: ds },
      repoProvider(PartnerEntity),
      repoProvider(PartnerAssetEntity),
      repoProvider(PartnerClientEntity),
      repoProvider(PartnerClientSecretEntity),
      repoProvider(PartnerClientScopeEntity),
      repoProvider(PartnerClientOriginEntity),
      repoProvider(PartnerExchangeEntity),
      repoProvider(PartnerExchangeAttemptEntity),
      repoProvider(PartnerExchangeJobEntity),
      repoProvider(PartnerFeePolicyEntity),
      repoProvider(PartnerPaymentIntentEntity),
      repoProvider(PartnerWebhookDeliveryEntity),
      repoProvider(UserPartnerLinkEntity),
      repoProvider(UserCoinWalletEntity),
      repoProvider(UserCoinLotEntity),
      repoProvider(CoinLedgerEntryEntity),
      repoProvider(CoinPurchaseEntity),
      repoProvider(UserEntity),
    ],
  })
    .overrideGuard(JwtAuthGuard)
    .useValue(new HeaderUserGuard())
    .compile();

  const app = module.createNestApplication({ logger: false });
  app.setGlobalPrefix('v1');
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  app.useGlobalFilters(new HttpExceptionFilter());
  await app.init();

  return {
    app,
    jobsWorker: module.get(PartnerExchangeJobsWorker),
    webhookWorker: module.get(PartnerWebhookDeliveryWorker),
    notifyReconRequired,
  };
}

export type SandboxPartner = RedeemFixture & {
  clientId: string;
  apiSecret: string;
};

/**
 * 샌드박스 업체 한 곳을 연동 완료 상태로 만든다.
 * Client(SERVER·SANDBOX·BRIT_OPERATIONS) · API Secret · 허용 Origin ·
 * Operations URL/서명 키 · Webhook URL/서명 키 · 수수료 정책 · 사용자 MS 지갑.
 */
export async function seedSandboxPartner(
  ds: DataSource,
  server: FakePartnerServer,
  options: { userNonSellableMs?: string; partnerCreditLimit?: string } = {},
): Promise<SandboxPartner> {
  const fixture = await seedRedeemFixture(ds, {
    redeemable: options.partnerCreditLimit ?? '100000',
  });
  const apiSecret = `sk_sbx_${randomUUID().replace(/-/g, '')}`;

  await ds.getRepository(PartnerClientEntity).update(fixture.client.id, {
    operationsBaseUrl: server.baseUrl,
    webhookUrl: server.webhookUrl,
    webhookEnabledAt: new Date(Date.now() - 60_000),
  });
  await ds.getRepository(PartnerClientOriginEntity).save({
    partnerClientId: fixture.client.id,
    origin: SANDBOX_RETURN_ORIGIN,
  });

  const secretRepo = ds.getRepository(PartnerClientSecretEntity);
  await secretRepo.save([
    secretRepo.create({
      partnerClientId: fixture.client.id,
      secretType: PartnerClientSecretType.API_SECRET,
      // 운영은 12 rounds. 테스트 속도를 위해 낮춘다 (검증 로직은 동일한 bcrypt.compare).
      secretHash: await bcrypt.hash(apiSecret, 4),
      secretEncrypted: null,
      status: PartnerClientSecretStatus.ACTIVE,
      expiresAt: null,
    }),
    secretRepo.create({
      partnerClientId: fixture.client.id,
      secretType: PartnerClientSecretType.OPERATIONS_SIGNING_SECRET,
      secretHash: 'sbx-ops-hash',
      secretEncrypted: encryptAccountNumber(
        server.operationsSecret,
        SANDBOX_ENCRYPTION_KEY,
      ),
      status: PartnerClientSecretStatus.ACTIVE,
      expiresAt: null,
    }),
    secretRepo.create({
      partnerClientId: fixture.client.id,
      secretType: PartnerClientSecretType.WEBHOOK_SECRET,
      secretHash: 'sbx-webhook-hash',
      secretEncrypted: encryptAccountNumber(
        server.webhookSecret,
        SANDBOX_ENCRYPTION_KEY,
      ),
      status: PartnerClientSecretStatus.ACTIVE,
      expiresAt: null,
    }),
  ]);

  const feeRepo = ds.getRepository(PartnerFeePolicyEntity);
  await feeRepo.save(
    [PartnerFeeTarget.CHARGE, PartnerFeeTarget.REDEEM].map((feeTarget) =>
      feeRepo.create({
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
    ),
  );

  const userNonSellableMs = options.userNonSellableMs ?? '50000';
  await ds.getRepository(UserCoinWalletEntity).save({
    userId: fixture.user.id,
    nonSellableBalance: userNonSellableMs,
    sellableBalance: '0',
    lockedNonSellableBalance: '0',
    lockedSellableBalance: '0',
    pendingSellableBalance: '0',
    status: CoinWalletStatus.ACTIVE,
  });
  if (BigInt(userNonSellableMs) > 0n) {
    await ds.getRepository(UserCoinLotEntity).save({
      userId: fixture.user.id,
      sourceType: CoinSourceType.BRIT_PURCHASE,
      sourceId: null,
      originalAmount: userNonSellableMs,
      remainingAmount: userNonSellableMs,
      lockedAmount: '0',
      consumedAmount: '0',
      isSellable: false,
      status: CoinLotStatus.AVAILABLE,
      availableAt: new Date(Date.now() - 60_000),
      consumedAt: null,
    });
  }

  return { ...fixture, clientId: fixture.client.clientId, apiSecret };
}

/** 재시도 대기(backoff) 중인 job·Webhook을 지금 바로 실행 가능하게 당긴다. */
export async function makeRetriesDue(ds: DataSource): Promise<void> {
  await ds.query(
    `UPDATE partner_exchange_jobs
        SET next_run_at = NOW() - INTERVAL '1 second'
      WHERE status = 'PENDING'`,
  );
  await ds.query(
    `UPDATE partner_webhook_deliveries
        SET next_attempt_at = NOW() - INTERVAL '1 second'
      WHERE status = 'PENDING'`,
  );
}
