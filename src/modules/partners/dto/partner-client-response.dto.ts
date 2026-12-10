import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

import { PartnerClientEnvironment } from '../domain/enums/partner-client-environment.enum';
import { PartnerClientProcessingModel } from '../domain/enums/partner-client-processing-model.enum';
import { PartnerClientScopeCode } from '../domain/enums/partner-client-scope-code.enum';
import { PartnerClientStatus } from '../domain/enums/partner-client-status.enum';
import { PartnerClientType } from '../domain/enums/partner-client-type.enum';
import { PartnerClientEntity } from '../infrastructure/entities/partner-client.entity';

export class PartnerClientResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  partnerId!: string;

  @ApiProperty({ description: 'SDK/API에 넣는 공개 client_id' })
  clientId!: string;

  @ApiProperty({ enum: PartnerClientType })
  clientType!: PartnerClientType;

  @ApiProperty({ enum: PartnerClientEnvironment })
  environment!: PartnerClientEnvironment;

  @ApiProperty()
  name!: string;

  @ApiPropertyOptional({ nullable: true })
  webhookUrl!: string | null;

  @ApiProperty({ enum: PartnerClientProcessingModel })
  processingModel!: PartnerClientProcessingModel;

  @ApiPropertyOptional({ nullable: true })
  operationsBaseUrl!: string | null;

  @ApiProperty({ enum: PartnerClientStatus })
  status!: PartnerClientStatus;

  @ApiProperty({ enum: PartnerClientScopeCode, isArray: true })
  scopes!: PartnerClientScopeCode[];

  @ApiProperty({ type: [String] })
  origins!: string[];

  @ApiProperty({ description: 'ACTIVE API_SECRET 존재 여부' })
  hasActiveApiSecret!: boolean;

  @ApiProperty()
  createdAt!: string;

  @ApiProperty()
  updatedAt!: string;

  static from(
    entity: PartnerClientEntity,
    extras?: {
      scopes?: PartnerClientScopeCode[];
      origins?: string[];
      hasActiveApiSecret?: boolean;
    },
  ): PartnerClientResponseDto {
    const dto = new PartnerClientResponseDto();
    dto.id = entity.id;
    dto.partnerId = entity.partnerId;
    dto.clientId = entity.clientId;
    dto.clientType = entity.clientType;
    dto.environment = entity.environment;
    dto.name = entity.name;
    dto.webhookUrl = entity.webhookUrl;
    dto.processingModel =
      entity.processingModel ?? PartnerClientProcessingModel.LEGACY_CONFIRM;
    dto.operationsBaseUrl = entity.operationsBaseUrl ?? null;
    dto.status = entity.status;
    dto.scopes =
      extras?.scopes ??
      (entity.scopes?.map((s) => s.scopeCode) ?? []);
    dto.origins =
      extras?.origins ?? (entity.origins?.map((o) => o.origin) ?? []);
    dto.hasActiveApiSecret = extras?.hasActiveApiSecret ?? false;
    dto.createdAt = entity.createdAt.toISOString();
    dto.updatedAt = entity.updatedAt.toISOString();
    return dto;
  }
}

/** 발급·회전 직후에만 원문 Secret을 한 번 포함한다. */
export class PartnerClientIssuedResponseDto extends PartnerClientResponseDto {
  @ApiPropertyOptional({
    nullable: true,
    description: 'SERVER Client 발급/회전 시 한 번만 반환. 저장하지 마세요.',
  })
  apiSecretPlaintext!: string | null;

  @ApiPropertyOptional({
    nullable: true,
    description:
      'Operations HMAC 서명 키 원문(발급 시 1회). 업체 서버에만 보관.',
  })
  operationsSigningSecretPlaintext!: string | null;

  @ApiPropertyOptional({
    nullable: true,
    description:
      'Webhook HMAC 서명 키 원문(발급/회전 시 1회). 업체 서버에만 보관.',
  })
  webhookSecretPlaintext!: string | null;

  @ApiPropertyOptional({
    nullable: true,
    description:
      '키를 회전했으면 이전 키가 함께 인정·병행 서명되는 마지막 시각 (ISO). 그 뒤로는 새 키만 쓴다. 이전 키가 없으면 null',
  })
  previousKeyExpiresAt!: string | null;

  static fromIssued(
    entity: PartnerClientEntity,
    extras: {
      scopes: PartnerClientScopeCode[];
      origins: string[];
      hasActiveApiSecret: boolean;
      apiSecretPlaintext: string | null;
      operationsSigningSecretPlaintext?: string | null;
      webhookSecretPlaintext?: string | null;
      previousKeyExpiresAt?: Date | null;
    },
  ): PartnerClientIssuedResponseDto {
    const base = PartnerClientResponseDto.from(entity, extras);
    const dto = new PartnerClientIssuedResponseDto();
    Object.assign(dto, base);
    dto.apiSecretPlaintext = extras.apiSecretPlaintext;
    dto.operationsSigningSecretPlaintext =
      extras.operationsSigningSecretPlaintext ?? null;
    dto.webhookSecretPlaintext = extras.webhookSecretPlaintext ?? null;
    dto.previousKeyExpiresAt =
      extras.previousKeyExpiresAt?.toISOString() ?? null;
    return dto;
  }
}

/** Client 수정으로 함께 일어난 일. 운영자 화면에 그대로 보여 주기 위한 요약이다. */
export class PartnerClientChangeSummaryDto {
  @ApiProperty({
    type: [String],
    description:
      '실제로 값이 바뀐 필드 (name·webhookUrl·processingModel·operationsBaseUrl·scopes·origins)',
    example: ['webhookUrl', 'origins'],
  })
  changedFields!: string[];

  @ApiProperty({
    description:
      '전송 대기(PENDING·CLAIMED) Webhook 중 새 Webhook URL로 목적지를 옮긴 건수',
    example: 3,
  })
  webhookDeliveriesRedirected!: number;

  @ApiProperty({
    description:
      'Webhook URL을 지워서 전송을 멈춘(SKIPPED) 대기 건수. 어드민 재전송으로 되살릴 수 있다.',
    example: 0,
  })
  webhookDeliveriesSkipped!: number;

  @ApiProperty({
    type: [String],
    description:
      '이번 요청으로 새로 발급한 키 종류 (원문은 응답에 한 번만 포함)',
    example: ['WEBHOOK_SECRET'],
  })
  issuedSecrets!: string[];

  @ApiProperty({
    type: [String],
    description: '운영자가 알아야 할 후속 조치 안내 (해요체)',
    example: ['대기 중이던 Webhook 3건을 새 주소로 보내요.'],
  })
  notices!: string[];
}

/** PATCH Client 응답: Client 현재 상태 + (발급 시) 키 원문 + 변경 요약 */
export class PartnerClientUpdatedResponseDto extends PartnerClientIssuedResponseDto {
  @ApiProperty({ type: PartnerClientChangeSummaryDto })
  changeSummary!: PartnerClientChangeSummaryDto;

  static fromUpdated(
    entity: PartnerClientEntity,
    extras: {
      scopes: PartnerClientScopeCode[];
      origins: string[];
      hasActiveApiSecret: boolean;
      operationsSigningSecretPlaintext: string | null;
      webhookSecretPlaintext: string | null;
      previousKeyExpiresAt: Date | null;
      changeSummary: PartnerClientChangeSummaryDto;
    },
  ): PartnerClientUpdatedResponseDto {
    const issued = PartnerClientIssuedResponseDto.fromIssued(entity, {
      ...extras,
      apiSecretPlaintext: null,
    });
    const dto = new PartnerClientUpdatedResponseDto();
    Object.assign(dto, issued);
    dto.changeSummary = extras.changeSummary;
    return dto;
  }
}

/** Webhook 테스트 전송 결과. 원장·Delivery와 무관한 진단용이다. */
export class PartnerWebhookTestResponseDto {
  @ApiProperty({ description: '업체 서버가 2xx로 응답했는지' })
  ok!: boolean;

  @ApiProperty({ description: '테스트 이벤트 id (X-Brit-Event-Id)' })
  eventId!: string;

  @ApiProperty({ description: '보낸 주소 (Client의 현재 Webhook URL)' })
  destinationUrl!: string;

  @ApiPropertyOptional({ nullable: true, example: 200 })
  httpStatus!: number | null;

  @ApiProperty({ description: '응답까지 걸린 시간(ms)', example: 132 })
  durationMs!: number;

  @ApiProperty({ description: '서명에 쓴 키 id (X-Brit-Key-Id)' })
  keyId!: string;

  @ApiProperty({
    description:
      '키 회전 유예 중이라 X-Brit-Signature-Previous도 함께 보냈는지',
  })
  sentPreviousSignature!: boolean;

  @ApiPropertyOptional({
    nullable: true,
    description:
      '실패 원인 code (WEBHOOK_HTTP_ERROR · WEBHOOK_REDIRECT_NOT_ALLOWED · WEBHOOK_TIMEOUT · WEBHOOK_TRANSPORT_ERROR · WEBHOOK_URL_UNSAFE)',
  })
  errorCode!: string | null;

  @ApiPropertyOptional({
    nullable: true,
    description: '업체 서버 응답 본문 앞 200자 (실패 시)',
  })
  responseSnippet!: string | null;

  @ApiProperty({
    description: '결과 설명 (해요체)',
    example: '업체 서버가 200로 응답했어요. 알림을 받을 준비가 됐어요.',
  })
  message!: string;
}

/**
 * 연동 주소(Operations·Webhook) 전환 전 점검용 — 이 Client로 아직 끝나지 않은 머니 흐름이 있는지 센다.
 * 숫자는 조회 시점 스냅샷이다. 전환 직전에 한 번 더 조회한다.
 */
export class PartnerClientInFlightResponseDto {
  @ApiProperty()
  partnerClientId!: string;

  @ApiProperty({ description: '조회 시각 (ISO-8601)' })
  checkedAt!: string;

  @ApiProperty({
    description:
      '진행 중 Exchange 수 (REQUESTED · ASSET_LOCKED · PARTNER_PROCESSING). 업체 Operations 응답을 기다리는 거래다.',
    example: 0,
  })
  inFlightExchangeCount!: number;

  @ApiProperty({
    description: '수동 정산 대기 Exchange 수 (RECONCILIATION_REQUIRED)',
    example: 0,
  })
  reconciliationRequiredCount!: number;

  @ApiProperty({
    description:
      '사용자 승인 후 처리 중인 결제 Intent 수 (USER_AUTHORIZED · PAYMENT_PROCESSING)',
    example: 0,
  })
  processingPaymentIntentCount!: number;

  @ApiProperty({
    description: '아직 보내지 않은 Webhook 수 (PENDING · CLAIMED)',
    example: 0,
  })
  pendingWebhookDeliveryCount!: number;

  @ApiProperty({
    description: '재시도를 다 써서 멈춘 Webhook 수 (FAILED)',
    example: 0,
  })
  failedWebhookDeliveryCount!: number;

  @ApiProperty({
    description:
      'Operations 주소를 바꿔도 되는지. 진행 중 Exchange · 처리 중 Intent · 수동 정산 대기가 모두 0일 때 true',
  })
  readyToSwitchOperations!: boolean;

  @ApiProperty({
    type: [String],
    description:
      '전환 전에 확인할 점 (해요체). 비어 있으면 바로 전환해도 돼요.',
  })
  notices!: string[];

  @ApiProperty({ description: '한 줄 결론 (해요체)' })
  message!: string;

  static from(input: {
    partnerClientId: string;
    checkedAt: Date;
    inFlightExchangeCount: number;
    reconciliationRequiredCount: number;
    processingPaymentIntentCount: number;
    pendingWebhookDeliveryCount: number;
    failedWebhookDeliveryCount: number;
  }): PartnerClientInFlightResponseDto {
    const dto = new PartnerClientInFlightResponseDto();
    dto.partnerClientId = input.partnerClientId;
    dto.checkedAt = input.checkedAt.toISOString();
    dto.inFlightExchangeCount = input.inFlightExchangeCount;
    dto.reconciliationRequiredCount = input.reconciliationRequiredCount;
    dto.processingPaymentIntentCount = input.processingPaymentIntentCount;
    dto.pendingWebhookDeliveryCount = input.pendingWebhookDeliveryCount;
    dto.failedWebhookDeliveryCount = input.failedWebhookDeliveryCount;
    dto.readyToSwitchOperations =
      input.inFlightExchangeCount === 0 &&
      input.processingPaymentIntentCount === 0 &&
      input.reconciliationRequiredCount === 0;

    const notices: string[] = [];
    if (input.inFlightExchangeCount > 0) {
      notices.push(
        `업체 응답을 기다리는 거래가 ${input.inFlightExchangeCount}건 있어요. 지금 Operations 주소를 바꾸면 결과 조회가 새 주소로 가서 처리 결과를 못 찾을 수 있어요. 모두 끝난 뒤 바꿔 주세요.`,
      );
    }
    if (input.processingPaymentIntentCount > 0) {
      notices.push(
        `사용자가 승인하고 처리 중인 결제가 ${input.processingPaymentIntentCount}건 있어요. 완료·실패로 바뀐 뒤 전환해 주세요.`,
      );
    }
    if (input.reconciliationRequiredCount > 0) {
      notices.push(
        `수동 정산이 필요한 거래가 ${input.reconciliationRequiredCount}건 있어요. 정산 화면에서 먼저 처리해 주세요. 이전 시스템 기록으로 확인해야 해요.`,
      );
    }
    if (input.pendingWebhookDeliveryCount > 0) {
      notices.push(
        `보내지 않은 알림이 ${input.pendingWebhookDeliveryCount}건 있어요. Webhook 주소를 바꾸면 새 주소로 옮겨 보내요.`,
      );
    }
    if (input.failedWebhookDeliveryCount > 0) {
      notices.push(
        `전송이 멈춘 알림이 ${input.failedWebhookDeliveryCount}건 있어요. 새 주소에서 받을 준비가 되면 정산 화면에서 재전송해 주세요.`,
      );
    }
    dto.notices = notices;
    dto.message = dto.readyToSwitchOperations
      ? '진행 중인 거래가 없어요. 지금 연동 주소를 바꿔도 돼요.'
      : '아직 끝나지 않은 거래가 있어요. 정리한 뒤 Operations 주소를 바꿔 주세요.';
    return dto;
  }
}
