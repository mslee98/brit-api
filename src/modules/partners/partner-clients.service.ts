import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { randomBytes, randomUUID } from 'crypto';
import { DataSource, EntityManager, In, Repository } from 'typeorm';

import { encryptAccountNumber } from '../../common/utils/account-crypto.util';
import { hashSecret } from '../../common/utils/password.util';
import { AuditLogService } from '../admins/audit-log.service';
import { AuditActionType } from '../admins/domain/enums/audit-action-type.enum';
import { AuditTargetType } from '../admins/domain/enums/audit-target-type.enum';
import { PARTNER_SECRET_ROTATION_GRACE_MS } from './domain/constants/partner-secret-rotation.constants';
import { PartnerClientEnvironment } from './domain/enums/partner-client-environment.enum';
import { PartnerExchangeStatus } from './domain/enums/partner-exchange-status.enum';
import { PartnerPaymentIntentStatus } from './domain/enums/partner-payment-intent-status.enum';
import { PartnerClientProcessingModel } from './domain/enums/partner-client-processing-model.enum';
import { PartnerClientScopeCode } from './domain/enums/partner-client-scope-code.enum';
import { PartnerClientSecretStatus } from './domain/enums/partner-client-secret-status.enum';
import { PartnerClientSecretType } from './domain/enums/partner-client-secret-type.enum';
import { PartnerClientStatus } from './domain/enums/partner-client-status.enum';
import { PartnerClientType } from './domain/enums/partner-client-type.enum';
import { PartnerMemberRole } from './domain/enums/partner-member-role.enum';
import { PartnerStatus } from './domain/enums/partner-status.enum';
import { PartnerWebhookDeliveryStatus } from './domain/enums/partner-webhook-delivery-status.enum';
import { CreatePartnerClientDto } from './dto/create-partner-client.dto';
import {
  PartnerClientChangeSummaryDto,
  PartnerClientInFlightResponseDto,
  PartnerClientIssuedResponseDto,
  PartnerClientResponseDto,
  PartnerClientUpdatedResponseDto,
  PartnerWebhookTestResponseDto,
} from './dto/partner-client-response.dto';
import {
  CreatePortalPartnerClientDto,
  UpdatePortalPartnerClientDto,
} from './dto/portal-partner-client.dto';
import { UpdatePartnerClientDto } from './dto/update-partner-client.dto';
import { PartnerDomainException } from './exceptions/partner.exceptions';
import { PartnerClientOriginEntity } from './infrastructure/entities/partner-client-origin.entity';
import { PartnerClientScopeEntity } from './infrastructure/entities/partner-client-scope.entity';
import { PartnerClientSecretEntity } from './infrastructure/entities/partner-client-secret.entity';
import { PartnerClientEntity } from './infrastructure/entities/partner-client.entity';
import { PartnerExchangeEntity } from './infrastructure/entities/partner-exchange.entity';
import { PartnerPaymentIntentEntity } from './infrastructure/entities/partner-payment-intent.entity';
import { PartnerEntity } from './infrastructure/entities/partner.entity';
import { PartnerWebhookDeliveryEntity } from './infrastructure/entities/partner-webhook-delivery.entity';
import { assertSafeOperationsBaseUrl } from './utils/partner-operations-url.util';
import {
  isPartnerSecretUsable,
  loadPartnerSigningKeys,
} from './utils/partner-signing-keys.util';
import {
  describeWebhookSendResult,
  sendSignedPartnerWebhook,
} from './utils/partner-webhook-send.util';
import { assertSafeWebhookUrl } from './utils/partner-webhook-url.util';

export const PORTAL_ALLOWED_CLIENT_SCOPES: readonly PartnerClientScopeCode[] = [
  PartnerClientScopeCode.USER_LINK,
  PartnerClientScopeCode.EXCHANGE_CHARGE,
  PartnerClientScopeCode.EXCHANGE_REDEEM,
  PartnerClientScopeCode.STATUS_READ,
];

export const PORTAL_SANDBOX_CLIENT_LIMIT = 5;

/** Webhook 테스트 전송 이벤트 이름. 업체는 이 이벤트에 2xx만 응답하면 된다. */
export const WEBHOOK_TEST_EVENT_TYPE = 'WEBHOOK_TEST';

/** Webhook URL 삭제로 멈춘 Delivery의 lastError */
export const WEBHOOK_URL_REMOVED_REASON = 'WEBHOOK_URL_REMOVED';

const PORTAL_AUDIT_REASON = {
  create: '업체 포털 Sandbox 연동 키 발급',
  update: '업체 포털 Sandbox 연동 키 수정',
  rotate: '업체 포털 Sandbox 비밀키 재발급',
} as const;

export type PartnerPortalActor = {
  userId: string;
  partnerId: string;
  memberRole: PartnerMemberRole;
};

/** 업체 Operations 응답을 기다리는 Exchange 상태 — 이 동안 주소를 바꾸면 결과 조회가 엇갈린다. */
const IN_FLIGHT_EXCHANGE_STATUSES = [
  PartnerExchangeStatus.REQUESTED,
  PartnerExchangeStatus.ASSET_LOCKED,
  PartnerExchangeStatus.PARTNER_PROCESSING,
];

/** 사용자가 승인한 뒤 결과가 아직 안 나온 결제 Intent 상태. */
const PROCESSING_PAYMENT_INTENT_STATUSES = [
  PartnerPaymentIntentStatus.USER_AUTHORIZED,
  PartnerPaymentIntentStatus.PAYMENT_PROCESSING,
];

@Injectable()
export class PartnerClientsService {
  constructor(
    @InjectRepository(PartnerEntity)
    private readonly partnerRepository: Repository<PartnerEntity>,
    @InjectRepository(PartnerClientEntity)
    private readonly clientRepository: Repository<PartnerClientEntity>,
    @InjectRepository(PartnerClientSecretEntity)
    private readonly secretRepository: Repository<PartnerClientSecretEntity>,
    private readonly auditLogService: AuditLogService,
    private readonly dataSource: DataSource,
    private readonly configService: ConfigService,
  ) {}

  async listClients(partnerId: string): Promise<PartnerClientResponseDto[]> {
    await this.requirePartner(partnerId);
    const clients = await this.clientRepository.find({
      where: { partnerId },
      relations: { scopes: true, origins: true },
      order: { createdAt: 'DESC' },
    });
    const secretFlags = await this.activeApiSecretFlags(
      clients.map((c) => c.id),
    );
    return clients.map((client) =>
      PartnerClientResponseDto.from(client, {
        hasActiveApiSecret: secretFlags.has(client.id),
      }),
    );
  }

  async getClient(
    partnerId: string,
    partnerClientId: string,
  ): Promise<PartnerClientResponseDto> {
    const client = await this.requireClient(partnerId, partnerClientId);
    const secretFlags = await this.activeApiSecretFlags([client.id]);
    return PartnerClientResponseDto.from(client, {
      hasActiveApiSecret: secretFlags.has(client.id),
    });
  }

  /**
   * 연동 주소 전환 전 점검. 이 Client로 아직 끝나지 않은 Exchange · Intent · Webhook을 센다.
   * 읽기 전용이며 스냅샷이다 — 전환 직전에 다시 조회해야 한다.
   */
  async getClientInFlight(
    partnerId: string,
    partnerClientId: string,
  ): Promise<PartnerClientInFlightResponseDto> {
    const client = await this.requireClient(partnerId, partnerClientId);
    const exchangeRepository = this.dataSource.getRepository(
      PartnerExchangeEntity,
    );
    const intentRepository = this.dataSource.getRepository(
      PartnerPaymentIntentEntity,
    );
    const deliveryRepository = this.dataSource.getRepository(
      PartnerWebhookDeliveryEntity,
    );
    const [
      inFlightExchangeCount,
      reconciliationRequiredCount,
      processingPaymentIntentCount,
      pendingWebhookDeliveryCount,
      failedWebhookDeliveryCount,
    ] = await Promise.all([
      exchangeRepository.count({
        where: {
          partnerClientId: client.id,
          status: In(IN_FLIGHT_EXCHANGE_STATUSES),
        },
      }),
      exchangeRepository.count({
        where: {
          partnerClientId: client.id,
          status: PartnerExchangeStatus.RECONCILIATION_REQUIRED,
        },
      }),
      intentRepository.count({
        where: {
          partnerClientId: client.id,
          status: In(PROCESSING_PAYMENT_INTENT_STATUSES),
        },
      }),
      deliveryRepository.count({
        where: {
          partnerClientId: client.id,
          status: In([
            PartnerWebhookDeliveryStatus.PENDING,
            PartnerWebhookDeliveryStatus.CLAIMED,
          ]),
        },
      }),
      deliveryRepository.count({
        where: {
          partnerClientId: client.id,
          status: PartnerWebhookDeliveryStatus.FAILED,
        },
      }),
    ]);
    return PartnerClientInFlightResponseDto.from({
      partnerClientId: client.id,
      checkedAt: new Date(),
      inFlightExchangeCount,
      reconciliationRequiredCount,
      processingPaymentIntentCount,
      pendingWebhookDeliveryCount,
      failedWebhookDeliveryCount,
    });
  }

  async createClient(
    actorUserId: string,
    partnerId: string,
    dto: CreatePartnerClientDto,
    ipAddress: string | null,
  ): Promise<PartnerClientIssuedResponseDto> {
    if (dto.scopes.length === 0) {
      throw PartnerDomainException.clientScopesRequired();
    }
    if (
      dto.clientType === PartnerClientType.PUBLIC_SDK &&
      (!dto.origins || dto.origins.length === 0)
    ) {
      throw PartnerDomainException.clientOriginsRequired();
    }

    return this.dataSource.transaction(async (manager) => {
      const partnerRepo = manager.getRepository(PartnerEntity);
      const clientRepo = manager.getRepository(PartnerClientEntity);
      const secretRepo = manager.getRepository(PartnerClientSecretEntity);
      const scopeRepo = manager.getRepository(PartnerClientScopeEntity);
      const originRepo = manager.getRepository(PartnerClientOriginEntity);

      const partner = await partnerRepo.findOne({ where: { id: partnerId } });
      if (!partner) {
        throw PartnerDomainException.notFound();
      }
      if (partner.status === PartnerStatus.TERMINATED) {
        throw PartnerDomainException.terminated();
      }

      let webhookUrl: string | null = dto.webhookUrl?.trim() || null;
      if (webhookUrl) {
        try {
          webhookUrl = assertSafeWebhookUrl(webhookUrl, dto.environment)
            .toString()
            .replace(/\/$/, '');
        } catch {
          throw PartnerDomainException.webhookUrlInvalid();
        }
      }

      const clientId = this.buildPublicClientId(partner.code, dto.environment);
      const client = clientRepo.create({
        partnerId,
        clientId,
        clientType: dto.clientType,
        environment: dto.environment,
        name: dto.name.trim(),
        webhookUrl,
        webhookEnabledAt: webhookUrl ? new Date() : null,
        status: PartnerClientStatus.ACTIVE,
      });
      const saved = await clientRepo.save(client);

      await scopeRepo.save(
        dto.scopes.map((scopeCode) =>
          scopeRepo.create({
            partnerClientId: saved.id,
            scopeCode,
          }),
        ),
      );

      const origins = (dto.origins ?? []).map((o) => o.trim()).filter(Boolean);
      if (origins.length > 0) {
        await originRepo.save(
          origins.map((origin) =>
            originRepo.create({
              partnerClientId: saved.id,
              origin,
            }),
          ),
        );
      }

      let apiSecretPlaintext: string | null = null;
      if (dto.clientType === PartnerClientType.SERVER) {
        apiSecretPlaintext = this.generateSecretPlaintext();
        await secretRepo.save(
          secretRepo.create({
            partnerClientId: saved.id,
            secretType: PartnerClientSecretType.API_SECRET,
            secretHash: await hashSecret(apiSecretPlaintext),
            status: PartnerClientSecretStatus.ACTIVE,
            expiresAt: null,
            revokedAt: null,
          }),
        );
      }

      let webhookSecretPlaintext: string | null = null;
      if (saved.webhookUrl) {
        webhookSecretPlaintext = (
          await this.issueWebhookSecretInTransaction(secretRepo, saved.id)
        ).plaintext;
      }

      await this.auditLogService.writeInTransaction(manager, {
        actorUserId,
        actionType: AuditActionType.CREATE_PARTNER_CLIENT,
        targetType: AuditTargetType.PARTNER_CLIENT,
        targetId: saved.id,
        beforeData: null,
        afterData: {
          partnerId,
          clientId: saved.clientId,
          clientType: saved.clientType,
          environment: saved.environment,
          scopes: dto.scopes,
          origins,
          issuedWebhookSecret: webhookSecretPlaintext != null,
        },
        reason: dto.reason,
        ipAddress,
      });

      return PartnerClientIssuedResponseDto.fromIssued(saved, {
        scopes: dto.scopes,
        origins,
        hasActiveApiSecret: apiSecretPlaintext != null,
        apiSecretPlaintext,
        webhookSecretPlaintext,
      });
    });
  }

  async updateClient(
    actorUserId: string,
    partnerId: string,
    partnerClientId: string,
    dto: UpdatePartnerClientDto,
    ipAddress: string | null,
  ): Promise<PartnerClientUpdatedResponseDto> {
    return this.dataSource.transaction(async (manager) => {
      const clientRepo = manager.getRepository(PartnerClientEntity);
      const scopeRepo = manager.getRepository(PartnerClientScopeEntity);
      const originRepo = manager.getRepository(PartnerClientOriginEntity);
      const secretRepo = manager.getRepository(PartnerClientSecretEntity);

      const client = await clientRepo.findOne({
        where: { id: partnerClientId, partnerId },
        relations: { scopes: true, origins: true },
      });
      if (!client) {
        throw PartnerDomainException.clientNotFound();
      }
      if (client.status === PartnerClientStatus.REVOKED) {
        throw PartnerDomainException.clientRevoked();
      }

      const before = {
        name: client.name,
        webhookUrl: client.webhookUrl,
        processingModel: client.processingModel,
        operationsBaseUrl: client.operationsBaseUrl,
        scopes: client.scopes?.map((s) => s.scopeCode) ?? [],
        origins: client.origins?.map((o) => o.origin) ?? [],
      };

      if (dto.name !== undefined) client.name = dto.name.trim();
      if (dto.webhookUrl !== undefined) {
        const raw = dto.webhookUrl?.trim() || null;
        if (raw) {
          try {
            client.webhookUrl = assertSafeWebhookUrl(raw, client.environment)
              .toString()
              .replace(/\/$/, '');
          } catch {
            throw PartnerDomainException.webhookUrlInvalid();
          }
        } else {
          client.webhookUrl = null;
        }
      }
      // 켠 시각은 null → URL일 때만 새로 찍는다. URL → URL 변경은 계속 켜진 상태라 유지한다.
      if (!before.webhookUrl && client.webhookUrl) {
        client.webhookEnabledAt = new Date();
      } else if (!client.webhookUrl) {
        client.webhookEnabledAt = null;
      }
      if (dto.processingModel !== undefined) {
        client.processingModel = dto.processingModel;
      }
      if (dto.operationsBaseUrl !== undefined) {
        const raw = dto.operationsBaseUrl?.trim() || null;
        if (raw) {
          try {
            client.operationsBaseUrl = assertSafeOperationsBaseUrl(
              raw,
              client.environment,
            )
              .toString()
              .replace(/\/$/, '');
          } catch {
            throw PartnerDomainException.operationsUrlInvalid();
          }
        } else {
          client.operationsBaseUrl = null;
        }
      }
      await clientRepo.save(client);

      let scopes = before.scopes;
      if (dto.scopes !== undefined) {
        if (dto.scopes.length === 0) {
          throw PartnerDomainException.clientScopesRequired();
        }
        await scopeRepo.delete({ partnerClientId: client.id });
        await scopeRepo.save(
          dto.scopes.map((scopeCode) =>
            scopeRepo.create({ partnerClientId: client.id, scopeCode }),
          ),
        );
        scopes = dto.scopes;
      }

      let origins = before.origins;
      if (dto.origins !== undefined) {
        if (
          client.clientType === PartnerClientType.PUBLIC_SDK &&
          dto.origins.length === 0
        ) {
          throw PartnerDomainException.clientOriginsRequired();
        }
        await originRepo.delete({ partnerClientId: client.id });
        const cleaned = dto.origins.map((o) => o.trim()).filter(Boolean);
        if (cleaned.length > 0) {
          await originRepo.save(
            cleaned.map((origin) =>
              originRepo.create({ partnerClientId: client.id, origin }),
            ),
          );
        }
        origins = cleaned;
      }

      const webhookRetarget = await this.retargetPendingWebhookDeliveries(
        manager,
        client.id,
        before.webhookUrl,
        client.webhookUrl,
      );

      let operationsSigningSecretPlaintext: string | null = null;
      const becameBritOperations =
        client.processingModel ===
          PartnerClientProcessingModel.BRIT_OPERATIONS &&
        before.processingModel !==
          PartnerClientProcessingModel.BRIT_OPERATIONS;
      const shouldIssueOpsSecret =
        dto.issueOperationsSigningSecret === true || becameBritOperations;

      let previousKeyExpiresAt: Date | null = null;
      if (shouldIssueOpsSecret) {
        previousKeyExpiresAt = await this.startRotationGrace(
          secretRepo,
          client.id,
          PartnerClientSecretType.OPERATIONS_SIGNING_SECRET,
        );
        operationsSigningSecretPlaintext = this.generateSecretPlaintext();
        const encryptionKey = this.configService.getOrThrow<string>(
          'ACCOUNT_ENCRYPTION_KEY',
        );
        await secretRepo.save(
          secretRepo.create({
            partnerClientId: client.id,
            secretType: PartnerClientSecretType.OPERATIONS_SIGNING_SECRET,
            secretHash: await hashSecret(operationsSigningSecretPlaintext),
            secretEncrypted: encryptAccountNumber(
              operationsSigningSecretPlaintext,
              encryptionKey,
            ),
            status: PartnerClientSecretStatus.ACTIVE,
            expiresAt: null,
            revokedAt: null,
          }),
        );
      }

      let webhookSecretPlaintext: string | null = null;
      const webhookNewlySet =
        Boolean(client.webhookUrl) && !before.webhookUrl;
      const shouldIssueWebhookSecret =
        dto.issueWebhookSecret === true || webhookNewlySet;
      if (shouldIssueWebhookSecret) {
        if (!client.webhookUrl) {
          throw PartnerDomainException.webhookUrlInvalid();
        }
        const issued = await this.issueWebhookSecretInTransaction(
          secretRepo,
          client.id,
        );
        webhookSecretPlaintext = issued.plaintext;
        previousKeyExpiresAt =
          issued.previousKeyExpiresAt ?? previousKeyExpiresAt;
      }

      await this.auditLogService.writeInTransaction(manager, {
        actorUserId,
        actionType: AuditActionType.UPDATE_PARTNER_CLIENT,
        targetType: AuditTargetType.PARTNER_CLIENT,
        targetId: client.id,
        beforeData: before,
        afterData: {
          name: client.name,
          webhookUrl: client.webhookUrl,
          processingModel: client.processingModel,
          operationsBaseUrl: client.operationsBaseUrl,
          scopes,
          origins,
          issuedOperationsSigningSecret: operationsSigningSecretPlaintext != null,
          issuedWebhookSecret: webhookSecretPlaintext != null,
          webhookDeliveriesRedirected: webhookRetarget.redirected,
          webhookDeliveriesSkipped: webhookRetarget.skipped,
          previousKeyExpiresAt: previousKeyExpiresAt?.toISOString() ?? null,
        },
        reason: dto.reason,
        ipAddress,
      });

      const secretFlags = await this.activeApiSecretFlags(
        [client.id],
        manager.getRepository(PartnerClientSecretEntity),
      );
      return PartnerClientUpdatedResponseDto.fromUpdated(client, {
        scopes,
        origins,
        hasActiveApiSecret: secretFlags.has(client.id),
        operationsSigningSecretPlaintext,
        webhookSecretPlaintext,
        previousKeyExpiresAt,
        changeSummary: buildClientChangeSummary({
          before,
          after: {
            name: client.name,
            webhookUrl: client.webhookUrl,
            processingModel: client.processingModel,
            operationsBaseUrl: client.operationsBaseUrl,
            scopes,
            origins,
          },
          webhookRetarget,
          issuedOperationsSigningSecret:
            operationsSigningSecretPlaintext != null,
          issuedWebhookSecret: webhookSecretPlaintext != null,
          previousKeyExpiresAt,
        }),
      });
    });
  }

  /**
   * Webhook URL이 바뀌면 아직 보내지 않은(PENDING·CLAIMED) Delivery를 새 URL로 옮긴다.
   * URL을 지우면 대기 건 전송을 멈춘다(SKIPPED). 이미 끝난 DELIVERED·FAILED 기록은 그대로 둔다.
   * CLAIMED는 진행 중인 1회 전송은 옛 URL로 끝나지만 다음 재시도부터 새 URL을 쓴다.
   */
  private async retargetPendingWebhookDeliveries(
    manager: EntityManager,
    partnerClientId: string,
    previousUrl: string | null,
    nextUrl: string | null,
  ): Promise<{ redirected: number; skipped: number }> {
    if (previousUrl === nextUrl) {
      return { redirected: 0, skipped: 0 };
    }
    const query = manager
      .getRepository(PartnerWebhookDeliveryEntity)
      .createQueryBuilder()
      .update(PartnerWebhookDeliveryEntity);
    const pendingStatuses = [
      PartnerWebhookDeliveryStatus.PENDING,
      PartnerWebhookDeliveryStatus.CLAIMED,
    ];

    if (nextUrl) {
      const result = await query
        .set({ destinationUrl: nextUrl })
        .where('partner_client_id = :partnerClientId', { partnerClientId })
        .andWhere('status IN (:...pendingStatuses)', { pendingStatuses })
        .execute();
      return { redirected: result.affected ?? 0, skipped: 0 };
    }

    const result = await query
      .set({
        status: PartnerWebhookDeliveryStatus.SKIPPED,
        lockedBy: null,
        leaseExpiresAt: null,
        lastError: WEBHOOK_URL_REMOVED_REASON,
      })
      .where('partner_client_id = :partnerClientId', { partnerClientId })
      .andWhere('status IN (:...pendingStatuses)', { pendingStatuses })
      .execute();
    return { redirected: 0, skipped: result.affected ?? 0 };
  }

  async rotateWebhookSecret(
    actorUserId: string,
    partnerId: string,
    partnerClientId: string,
    reason: string,
    ipAddress: string | null,
  ): Promise<PartnerClientIssuedResponseDto> {
    return this.dataSource.transaction(async (manager) => {
      const clientRepo = manager.getRepository(PartnerClientEntity);
      const secretRepo = manager.getRepository(PartnerClientSecretEntity);

      const client = await clientRepo.findOne({
        where: { id: partnerClientId, partnerId },
        relations: { scopes: true, origins: true },
      });
      if (!client) {
        throw PartnerDomainException.clientNotFound();
      }
      if (client.status !== PartnerClientStatus.ACTIVE) {
        throw PartnerDomainException.clientNotActive();
      }
      if (!client.webhookUrl) {
        throw PartnerDomainException.webhookUrlInvalid();
      }

      const issued = await this.issueWebhookSecretInTransaction(
        secretRepo,
        client.id,
      );

      await this.auditLogService.writeInTransaction(manager, {
        actorUserId,
        actionType: AuditActionType.ROTATE_PARTNER_CLIENT_SECRET,
        targetType: AuditTargetType.PARTNER_CLIENT,
        targetId: client.id,
        beforeData: null,
        afterData: {
          secretType: PartnerClientSecretType.WEBHOOK_SECRET,
          previousKeyExpiresAt:
            issued.previousKeyExpiresAt?.toISOString() ?? null,
        },
        reason,
        ipAddress,
      });

      const secretFlags = await this.activeApiSecretFlags(
        [client.id],
        secretRepo,
      );
      return PartnerClientIssuedResponseDto.fromIssued(client, {
        scopes: client.scopes?.map((s) => s.scopeCode) ?? [],
        origins: client.origins?.map((o) => o.origin) ?? [],
        hasActiveApiSecret: secretFlags.has(client.id),
        apiSecretPlaintext: null,
        webhookSecretPlaintext: issued.plaintext,
        previousKeyExpiresAt: issued.previousKeyExpiresAt,
      });
    });
  }

  async rotateApiSecret(
    actorUserId: string,
    partnerId: string,
    partnerClientId: string,
    reason: string,
    ipAddress: string | null,
  ): Promise<PartnerClientIssuedResponseDto> {
    return this.dataSource.transaction(async (manager) => {
      const clientRepo = manager.getRepository(PartnerClientEntity);
      const secretRepo = manager.getRepository(PartnerClientSecretEntity);

      const client = await clientRepo.findOne({
        where: { id: partnerClientId, partnerId },
        relations: { scopes: true, origins: true },
      });
      if (!client) {
        throw PartnerDomainException.clientNotFound();
      }
      if (client.status !== PartnerClientStatus.ACTIVE) {
        throw PartnerDomainException.clientNotActive();
      }
      if (client.clientType !== PartnerClientType.SERVER) {
        throw PartnerDomainException.clientSecretNotApplicable();
      }

      // 이전 키는 유예 시간 동안 함께 인정한다 (업체가 새 키를 배포할 시간).
      const previousKeyExpiresAt = await this.startRotationGrace(
        secretRepo,
        client.id,
        PartnerClientSecretType.API_SECRET,
      );

      const apiSecretPlaintext = this.generateSecretPlaintext();
      await secretRepo.save(
        secretRepo.create({
          partnerClientId: client.id,
          secretType: PartnerClientSecretType.API_SECRET,
          secretHash: await hashSecret(apiSecretPlaintext),
          status: PartnerClientSecretStatus.ACTIVE,
          expiresAt: null,
          revokedAt: null,
        }),
      );

      await this.auditLogService.writeInTransaction(manager, {
        actorUserId,
        actionType: AuditActionType.ROTATE_PARTNER_CLIENT_SECRET,
        targetType: AuditTargetType.PARTNER_CLIENT,
        targetId: client.id,
        beforeData: null,
        afterData: {
          secretType: PartnerClientSecretType.API_SECRET,
          previousKeyExpiresAt: previousKeyExpiresAt?.toISOString() ?? null,
        },
        reason,
        ipAddress,
      });

      return PartnerClientIssuedResponseDto.fromIssued(client, {
        scopes: client.scopes?.map((s) => s.scopeCode) ?? [],
        origins: client.origins?.map((o) => o.origin) ?? [],
        hasActiveApiSecret: true,
        apiSecretPlaintext,
        previousKeyExpiresAt,
      });
    });
  }

  async revokeClient(
    actorUserId: string,
    partnerId: string,
    partnerClientId: string,
    reason: string,
    ipAddress: string | null,
  ): Promise<void> {
    await this.dataSource.transaction(async (manager) => {
      const clientRepo = manager.getRepository(PartnerClientEntity);
      const secretRepo = manager.getRepository(PartnerClientSecretEntity);

      const client = await clientRepo.findOne({
        where: { id: partnerClientId, partnerId },
      });
      if (!client) {
        throw PartnerDomainException.clientNotFound();
      }
      if (client.status === PartnerClientStatus.REVOKED) {
        throw PartnerDomainException.clientRevoked();
      }

      const beforeStatus = client.status;
      client.status = PartnerClientStatus.REVOKED;
      await clientRepo.save(client);

      const now = new Date();
      const actives = await secretRepo.find({
        where: {
          partnerClientId: client.id,
          status: PartnerClientSecretStatus.ACTIVE,
        },
      });
      for (const secret of actives) {
        secret.status = PartnerClientSecretStatus.REVOKED;
        secret.revokedAt = now;
        await secretRepo.save(secret);
      }

      await this.auditLogService.writeInTransaction(manager, {
        actorUserId,
        actionType: AuditActionType.REVOKE_PARTNER_CLIENT,
        targetType: AuditTargetType.PARTNER_CLIENT,
        targetId: client.id,
        beforeData: { status: beforeStatus },
        afterData: {
          status: PartnerClientStatus.REVOKED,
          revokedSecretCount: actives.length,
        },
        reason,
        ipAddress,
      });
    });
  }

  async createPortalClient(
    actor: PartnerPortalActor,
    dto: CreatePortalPartnerClientDto,
    ipAddress: string | null,
  ): Promise<PartnerClientIssuedResponseDto> {
    await this.requirePortalManager(actor);
    const disallowed = dto.scopes.find(
      (scope) => !PORTAL_ALLOWED_CLIENT_SCOPES.includes(scope),
    );
    if (disallowed) {
      throw PartnerDomainException.portalClientScopeNotAllowed(disallowed);
    }

    const activeSandboxCount = await this.clientRepository.count({
      where: {
        partnerId: actor.partnerId,
        environment: PartnerClientEnvironment.SANDBOX,
        status: PartnerClientStatus.ACTIVE,
      },
    });
    if (activeSandboxCount >= PORTAL_SANDBOX_CLIENT_LIMIT) {
      throw PartnerDomainException.portalClientLimitExceeded(
        PORTAL_SANDBOX_CLIENT_LIMIT,
      );
    }

    return this.createClient(
      actor.userId,
      actor.partnerId,
      {
        environment: PartnerClientEnvironment.SANDBOX,
        clientType: dto.clientType,
        name: dto.name,
        webhookUrl: null,
        scopes: dto.scopes,
        origins: dto.origins,
        reason: PORTAL_AUDIT_REASON.create,
      },
      ipAddress,
    );
  }

  async updatePortalClient(
    actor: PartnerPortalActor,
    partnerClientId: string,
    dto: UpdatePortalPartnerClientDto,
    ipAddress: string | null,
  ): Promise<PartnerClientResponseDto> {
    await this.requirePortalManager(actor);
    await this.requirePortalSandboxClient(actor.partnerId, partnerClientId);
    return this.updateClient(
      actor.userId,
      actor.partnerId,
      partnerClientId,
      {
        name: dto.name,
        origins: dto.origins,
        reason: PORTAL_AUDIT_REASON.update,
      },
      ipAddress,
    );
  }

  async rotatePortalClientSecret(
    actor: PartnerPortalActor,
    partnerClientId: string,
    ipAddress: string | null,
  ): Promise<PartnerClientIssuedResponseDto> {
    await this.requirePortalManager(actor);
    await this.requirePortalSandboxClient(actor.partnerId, partnerClientId);
    return this.rotateApiSecret(
      actor.userId,
      actor.partnerId,
      partnerClientId,
      PORTAL_AUDIT_REASON.rotate,
      ipAddress,
    );
  }

  /**
   * Webhook 테스트 전송 (진단용). 서명한 `WEBHOOK_TEST` 이벤트를 현재 Webhook URL로 한 번 보낸다.
   * Delivery를 만들지 않고 원장·Exchange도 바꾸지 않는다.
   */
  async sendTestWebhook(
    partnerId: string,
    partnerClientId: string,
  ): Promise<PartnerWebhookTestResponseDto> {
    const client = await this.requireClient(partnerId, partnerClientId);
    if (client.status !== PartnerClientStatus.ACTIVE) {
      throw PartnerDomainException.clientNotActive();
    }
    if (!client.webhookUrl) {
      throw PartnerDomainException.webhookUrlNotConfigured();
    }
    const keys = await loadPartnerSigningKeys(
      this.dataSource.getRepository(PartnerClientSecretEntity),
      {
        partnerClientId: client.id,
        secretType: PartnerClientSecretType.WEBHOOK_SECRET,
        encryptionKey: this.configService.getOrThrow<string>(
          'ACCOUNT_ENCRYPTION_KEY',
        ),
      },
    );
    if (!keys) {
      throw PartnerDomainException.webhookSecretMissing();
    }

    const eventId = randomUUID();
    const rawBody = JSON.stringify({
      eventId,
      event: WEBHOOK_TEST_EVENT_TYPE,
      test: true,
      clientId: client.clientId,
      sentAt: new Date().toISOString(),
    });
    const result = await sendSignedPartnerWebhook({
      destinationUrl: client.webhookUrl,
      environment: client.environment,
      keys,
      eventId,
      rawBody,
    });

    const dto = new PartnerWebhookTestResponseDto();
    dto.ok = result.ok;
    dto.eventId = eventId;
    dto.destinationUrl = client.webhookUrl;
    dto.httpStatus = result.httpStatus;
    dto.durationMs = result.durationMs;
    dto.keyId = keys.current.keyId;
    dto.sentPreviousSignature = result.sentPreviousSignature;
    dto.errorCode = result.errorCode;
    dto.responseSnippet = result.responseSnippet;
    dto.message = describeWebhookSendResult(result);
    return dto;
  }

  async sendPortalTestWebhook(
    actor: PartnerPortalActor,
    partnerClientId: string,
  ): Promise<PartnerWebhookTestResponseDto> {
    await this.requirePortalManager(actor);
    return this.sendTestWebhook(actor.partnerId, partnerClientId);
  }

  /** 포털 쓰기: OWNER + ACTIVE 업체만. SUSPENDED는 조회만 허용한다. */
  private async requirePortalManager(actor: PartnerPortalActor): Promise<void> {
    if (actor.memberRole !== PartnerMemberRole.OWNER) {
      throw PartnerDomainException.portalOwnerRequired();
    }
    const partner = await this.requirePartner(actor.partnerId);
    if (partner.status !== PartnerStatus.ACTIVE) {
      throw PartnerDomainException.portalPartnerNotActive();
    }
  }

  private async requirePortalSandboxClient(
    partnerId: string,
    partnerClientId: string,
  ): Promise<PartnerClientEntity> {
    const client = await this.requireClient(partnerId, partnerClientId);
    if (client.environment !== PartnerClientEnvironment.SANDBOX) {
      throw PartnerDomainException.portalClientSandboxOnly();
    }
    return client;
  }

  private async requirePartner(partnerId: string): Promise<PartnerEntity> {
    const partner = await this.partnerRepository.findOne({
      where: { id: partnerId },
    });
    if (!partner) {
      throw PartnerDomainException.notFound();
    }
    return partner;
  }

  private async requireClient(
    partnerId: string,
    partnerClientId: string,
  ): Promise<PartnerClientEntity> {
    const client = await this.clientRepository.findOne({
      where: { id: partnerClientId, partnerId },
      relations: { scopes: true, origins: true },
    });
    if (!client) {
      throw PartnerDomainException.clientNotFound();
    }
    return client;
  }

  private async activeApiSecretFlags(
    clientIds: string[],
    secretRepo: Repository<PartnerClientSecretEntity> = this.secretRepository,
  ): Promise<Set<string>> {
    if (clientIds.length === 0) return new Set();
    const rows = await secretRepo.find({
      where: {
        partnerClientId: In(clientIds),
        secretType: PartnerClientSecretType.API_SECRET,
        status: PartnerClientSecretStatus.ACTIVE,
      },
      select: ['partnerClientId'],
    });
    return new Set(rows.map((r) => r.partnerClientId));
  }

  private buildPublicClientId(
    partnerCode: string,
    environment: PartnerClientEnvironment,
  ): string {
    const env =
      environment === PartnerClientEnvironment.PRODUCTION ? 'prod' : 'sandbox';
    const suffix = randomBytes(4).toString('hex');
    return `${partnerCode.toLowerCase()}_${env}_${suffix}`;
  }

  /**
   * ACTIVE WEBHOOK_SECRET을 폐기하고 새 키를 암호화 저장한 뒤 원문을 반환한다.
   * B4-5 이전 해시-only 행은 서명에 쓸 수 없으므로 회전이 필요하다.
   */
  private async issueWebhookSecretInTransaction(
    secretRepo: Repository<PartnerClientSecretEntity>,
    partnerClientId: string,
  ): Promise<{ plaintext: string; previousKeyExpiresAt: Date | null }> {
    const previousKeyExpiresAt = await this.startRotationGrace(
      secretRepo,
      partnerClientId,
      PartnerClientSecretType.WEBHOOK_SECRET,
    );

    const plaintext = this.generateSecretPlaintext();
    const encryptionKey = this.configService.getOrThrow<string>(
      'ACCOUNT_ENCRYPTION_KEY',
    );
    await secretRepo.save(
      secretRepo.create({
        partnerClientId,
        secretType: PartnerClientSecretType.WEBHOOK_SECRET,
        secretHash: await hashSecret(plaintext),
        secretEncrypted: encryptAccountNumber(plaintext, encryptionKey),
        status: PartnerClientSecretStatus.ACTIVE,
        expiresAt: null,
        revokedAt: null,
      }),
    );
    return { plaintext, previousKeyExpiresAt };
  }

  /**
   * 키 회전: 이전 ACTIVE 키를 바로 폐기하지 않고 유예 만료(expiresAt)를 건다.
   * 이미 유예 중인 키는 더 늦추지 않고, 유예가 지난 키는 이때 REVOKED로 정리한다.
   * 이전 키가 끝나는 시각을 돌려준다 (이전 키가 없으면 null).
   */
  private async startRotationGrace(
    secretRepo: Repository<PartnerClientSecretEntity>,
    partnerClientId: string,
    secretType: PartnerClientSecretType,
  ): Promise<Date | null> {
    const now = new Date();
    const graceEndsAt = new Date(
      now.getTime() + PARTNER_SECRET_ROTATION_GRACE_MS,
    );
    const actives = await secretRepo.find({
      where: {
        partnerClientId,
        secretType,
        status: PartnerClientSecretStatus.ACTIVE,
      },
    });

    let latestEnd: Date | null = null;
    for (const secret of actives) {
      if (!isPartnerSecretUsable(secret, now)) {
        secret.status = PartnerClientSecretStatus.REVOKED;
        secret.revokedAt = now;
        await secretRepo.save(secret);
        continue;
      }
      if (!secret.expiresAt || secret.expiresAt > graceEndsAt) {
        secret.expiresAt = graceEndsAt;
        await secretRepo.save(secret);
      }
      if (!latestEnd || secret.expiresAt > latestEnd) {
        latestEnd = secret.expiresAt;
      }
    }
    return latestEnd;
  }

  private generateSecretPlaintext(): string {
    return `brt_${randomBytes(24).toString('base64url')}`;
  }
}

type ClientEditableSnapshot = {
  name: string;
  webhookUrl: string | null;
  processingModel: PartnerClientProcessingModel;
  operationsBaseUrl: string | null;
  scopes: string[];
  origins: string[];
};

function sameSet(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  const left = new Set(a);
  return b.every((v) => left.has(v));
}

/** PATCH Client 결과를 운영자가 바로 읽을 수 있는 요약으로 만든다. */
export function buildClientChangeSummary(input: {
  before: ClientEditableSnapshot;
  after: ClientEditableSnapshot;
  webhookRetarget: { redirected: number; skipped: number };
  issuedOperationsSigningSecret: boolean;
  issuedWebhookSecret: boolean;
  previousKeyExpiresAt?: Date | null;
}): PartnerClientChangeSummaryDto {
  const { before, after, webhookRetarget } = input;
  const changedFields: string[] = [];
  if (before.name !== after.name) changedFields.push('name');
  if (before.webhookUrl !== after.webhookUrl) changedFields.push('webhookUrl');
  if (before.processingModel !== after.processingModel) {
    changedFields.push('processingModel');
  }
  if (before.operationsBaseUrl !== after.operationsBaseUrl) {
    changedFields.push('operationsBaseUrl');
  }
  if (!sameSet(before.scopes, after.scopes)) changedFields.push('scopes');
  if (!sameSet(before.origins, after.origins)) changedFields.push('origins');

  const issuedSecrets: string[] = [];
  if (input.issuedOperationsSigningSecret) {
    issuedSecrets.push(PartnerClientSecretType.OPERATIONS_SIGNING_SECRET);
  }
  if (input.issuedWebhookSecret) {
    issuedSecrets.push(PartnerClientSecretType.WEBHOOK_SECRET);
  }

  const notices: string[] = [];
  if (changedFields.length === 0 && issuedSecrets.length === 0) {
    notices.push('바뀐 값이 없어요.');
  }
  if (changedFields.includes('origins')) {
    notices.push(
      '허용 Origin을 바꿨어요. 새 충전·환전·연결 요청부터 적용되고, 이미 열린 팝업은 만들 때 받은 returnOrigin으로 결과를 보내요.',
    );
  }
  if (webhookRetarget.redirected > 0) {
    notices.push(
      `대기 중이던 Webhook ${webhookRetarget.redirected}건을 새 주소로 보내요.`,
    );
  }
  if (webhookRetarget.skipped > 0) {
    notices.push(
      `Webhook URL을 지워서 대기 중이던 ${webhookRetarget.skipped}건 전송을 멈췄어요. 필요하면 대사 화면에서 재전송해 주세요.`,
    );
  }
  if (changedFields.includes('operationsBaseUrl')) {
    notices.push(
      'Operations URL을 바꿨어요. 진행 중인 충전·환전도 다음 호출부터 새 주소를 써요. 새 서버가 이전 거래를 조회할 수 있는지 업체에 확인해 주세요.',
    );
  }
  const graceNotice = input.previousKeyExpiresAt
    ? `이전 키도 ${formatKstDateTime(input.previousKeyExpiresAt)}까지 함께 서명해서 보내요. 그 전에 업체 서버에 새 키를 반영해 주세요.`
    : '이전 키가 없어서 바로 새 키만 써요. 업체 서버에 새 키를 반영해 주세요.';
  if (input.issuedWebhookSecret) {
    notices.push(
      `새 Webhook 서명 키를 발급했어요. ${graceNotice} 원문은 이 응답에서만 볼 수 있어요.`,
    );
  }
  if (input.issuedOperationsSigningSecret) {
    notices.push(
      `새 Operations 서명 키를 발급했어요. ${graceNotice} 원문은 이 응답에서만 볼 수 있어요.`,
    );
  }

  const summary = new PartnerClientChangeSummaryDto();
  summary.changedFields = changedFields;
  summary.webhookDeliveriesRedirected = webhookRetarget.redirected;
  summary.webhookDeliveriesSkipped = webhookRetarget.skipped;
  summary.issuedSecrets = issuedSecrets;
  summary.notices = notices;
  return summary;
}

/** 안내 문구용 KST 시각 (예: 2026-12-11 14:05 KST) */
function formatKstDateTime(date: Date): string {
  const kst = new Date(date.getTime() + 9 * 60 * 60 * 1000);
  const iso = kst.toISOString();
  return `${iso.slice(0, 10)} ${iso.slice(11, 16)} KST`;
}
