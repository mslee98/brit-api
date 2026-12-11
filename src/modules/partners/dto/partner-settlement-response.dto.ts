import { ApiProperty } from '@nestjs/swagger';

import { PaginationMeta } from '../../../common/dto/pagination-query.dto';
import { PartnerExchangeType } from '../domain/enums/partner-exchange-type.enum';
import { PartnerSettlementAllocationStatus } from '../domain/enums/partner-settlement-allocation-status.enum';
import { PartnerSettlementCycle } from '../domain/enums/partner-settlement-cycle.enum';
import { PartnerSettlementDepositMethod } from '../domain/enums/partner-settlement-deposit-method.enum';
import { PartnerSettlementDepositSource } from '../domain/enums/partner-settlement-deposit-source.enum';
import { PartnerSettlementDepositStatus } from '../domain/enums/partner-settlement-deposit-status.enum';
import {
  PartnerSettlementEntityType,
  PartnerSettlementEventAction,
} from '../domain/enums/partner-settlement-event.enum';
import { PartnerSettlementGenerationType } from '../domain/enums/partner-settlement-generation-type.enum';
import { PartnerSettlementPolicySource } from '../domain/enums/partner-settlement-policy-source.enum';
import { PartnerSettlementStatementStatus } from '../domain/enums/partner-settlement-statement-status.enum';
import { PartnerSettlementVoidReason } from '../domain/enums/partner-settlement-void-reason.enum';
import { UsdtNetwork } from '../domain/enums/usdt-network.enum';
import { PartnerSettlementAllocationEntity } from '../infrastructure/entities/partner-settlement-allocation.entity';
import { PartnerSettlementDepositFileEntity } from '../infrastructure/entities/partner-settlement-deposit-file.entity';
import { PartnerSettlementRefundEntity } from '../infrastructure/entities/partner-settlement-refund.entity';
import { PartnerSettlementDepositEntity } from '../infrastructure/entities/partner-settlement-deposit.entity';
import { PartnerSettlementEventEntity } from '../infrastructure/entities/partner-settlement-event.entity';
import { PartnerSettlementPolicyEntity } from '../infrastructure/entities/partner-settlement-policy.entity';
import { PartnerSettlementStatementEntity } from '../infrastructure/entities/partner-settlement-statement.entity';
import { subAmount } from '../../coins/utils/coin-amount.util';

export class PartnerSettlementPolicyResponseDto {
  @ApiProperty() id!: string;
  @ApiProperty() partnerId!: string;
  @ApiProperty({ enum: PartnerSettlementCycle }) cycle!: PartnerSettlementCycle;
  @ApiProperty({ nullable: true, type: Number }) weekday!: number | null;
  @ApiProperty({ nullable: true, type: Number }) monthDay!: number | null;
  @ApiProperty({ nullable: true, type: Number }) intervalDays!: number | null;
  @ApiProperty({ nullable: true, type: String }) anchorDate!: string | null;
  @ApiProperty() cutoffHour!: number;
  @ApiProperty() paymentDueDays!: number;
  @ApiProperty({ enum: PartnerSettlementPolicySource })
  source!: PartnerSettlementPolicySource;
  @ApiProperty() isCurrent!: boolean;
  @ApiProperty({ description: '이관 때 정산 값이 갈려 사람 확인이 필요함' })
  requiresReview!: boolean;
  @ApiProperty({ nullable: true, type: String }) reviewNote!: string | null;
  @ApiProperty({ nullable: true, type: String }) reason!: string | null;
  @ApiProperty({ nullable: true, type: String }) createdByUserId!:
    string | null;
  @ApiProperty() createdAt!: string;

  static from(
    entity: PartnerSettlementPolicyEntity,
  ): PartnerSettlementPolicyResponseDto {
    const dto = new PartnerSettlementPolicyResponseDto();
    dto.id = entity.id;
    dto.partnerId = entity.partnerId;
    dto.cycle = entity.cycle;
    dto.weekday = entity.weekday;
    dto.monthDay = entity.monthDay;
    dto.intervalDays = entity.intervalDays;
    dto.anchorDate = entity.anchorDate;
    dto.cutoffHour = entity.cutoffHour;
    dto.paymentDueDays = entity.paymentDueDays;
    dto.source = entity.source;
    dto.isCurrent = entity.isCurrent;
    dto.requiresReview = entity.requiresReview;
    dto.reviewNote = entity.reviewNote;
    dto.reason = entity.reason;
    dto.createdByUserId = entity.createdByUserId;
    dto.createdAt = entity.createdAt.toISOString();
    return dto;
  }
}

export class PartnerSettlementStatementResponseDto {
  @ApiProperty() id!: string;
  @ApiProperty() statementNumber!: string;
  @ApiProperty() partnerId!: string;
  @ApiProperty() settlementPolicyId!: string;
  @ApiProperty({ description: '만들 때의 정산 정책 값' })
  policySnapshot!: Record<string, unknown>;
  @ApiProperty() periodStart!: string;
  @ApiProperty({ description: '제외 경계' }) periodEnd!: string;
  @ApiProperty({
    description: '실제 입금 기한 (늦게 발행하면 원래 기한보다 뒤)',
  })
  dueAt!: string;
  @ApiProperty({ description: '원래 입금 기한 = 기간 끝 + 입금 기한 일수' })
  originalDueAt!: string;
  @ApiProperty({ enum: PartnerSettlementGenerationType })
  generationType!: PartnerSettlementGenerationType;
  @ApiProperty({ description: '당기 건수' }) currentCount!: number;
  @ApiProperty({ description: '당기 수수료' }) currentAmount!: string;
  @ApiProperty({ description: '이월 건수' }) carriedCount!: number;
  @ApiProperty({ description: '이월 수수료' }) carriedAmount!: string;
  @ApiProperty() totalAmount!: string;
  @ApiProperty() paidAmount!: string;
  @ApiProperty({ description: '남은 금액 (VOID면 0)' })
  outstandingAmount!: string;
  @ApiProperty({ enum: PartnerSettlementStatementStatus })
  status!: PartnerSettlementStatementStatus;
  @ApiProperty({ description: '기한 지남 + 정산 완료 아님' })
  isOverdue!: boolean;
  @ApiProperty({ nullable: true, type: String }) paidAt!: string | null;
  @ApiProperty({ nullable: true, type: String }) voidedAt!: string | null;
  @ApiProperty({ nullable: true, type: String }) voidedByUserId!: string | null;
  @ApiProperty({ enum: PartnerSettlementVoidReason, nullable: true })
  voidReasonCode!: PartnerSettlementVoidReason | null;
  @ApiProperty({ nullable: true, type: String }) voidReason!: string | null;
  @ApiProperty({ nullable: true, type: String }) createdByUserId!:
    string | null;
  @ApiProperty() createdAt!: string;

  static from(
    entity: PartnerSettlementStatementEntity,
    now: Date,
  ): PartnerSettlementStatementResponseDto {
    const dto = new PartnerSettlementStatementResponseDto();
    const isVoid = entity.status === PartnerSettlementStatementStatus.VOID;
    dto.id = entity.id;
    dto.statementNumber = entity.statementNumber;
    dto.partnerId = entity.partnerId;
    dto.settlementPolicyId = entity.settlementPolicyId;
    dto.policySnapshot = entity.policySnapshot;
    dto.periodStart = entity.periodStart.toISOString();
    dto.periodEnd = entity.periodEnd.toISOString();
    dto.dueAt = entity.dueAt.toISOString();
    dto.originalDueAt = entity.originalDueAt.toISOString();
    dto.generationType = entity.generationType;
    dto.currentCount = entity.currentCount;
    dto.currentAmount = entity.currentAmount;
    dto.carriedCount = entity.carriedCount;
    dto.carriedAmount = entity.carriedAmount;
    dto.totalAmount = entity.totalAmount;
    dto.paidAmount = entity.paidAmount;
    dto.outstandingAmount = isVoid
      ? '0'
      : subAmount(entity.totalAmount, entity.paidAmount);
    dto.status = entity.status;
    dto.isOverdue =
      !isVoid &&
      entity.status !== PartnerSettlementStatementStatus.PAID &&
      entity.dueAt.getTime() < now.getTime();
    dto.paidAt = entity.paidAt?.toISOString() ?? null;
    dto.voidedAt = entity.voidedAt?.toISOString() ?? null;
    dto.voidedByUserId = entity.voidedByUserId;
    dto.voidReasonCode = entity.voidReasonCode;
    dto.voidReason = entity.voidReason;
    dto.createdByUserId = entity.createdByUserId;
    dto.createdAt = entity.createdAt.toISOString();
    return dto;
  }
}

export class PartnerSettlementStatementItemResponseDto {
  @ApiProperty() id!: string;
  @ApiProperty() accrualId!: string;
  @ApiProperty() partnerExchangeId!: string;
  @ApiProperty({ nullable: true, type: String }) exchangeNumber!: string | null;
  @ApiProperty({ enum: PartnerExchangeType })
  exchangeType!: PartnerExchangeType;
  @ApiProperty() feeAmount!: string;
  @ApiProperty({ description: '수수료 최초 발생 시각' }) accruedAt!: string;
  @ApiProperty({ description: '기간 시작 전 발생분(이월)' })
  isCarriedOver!: boolean;
  @ApiProperty({
    nullable: true,
    type: String,
    description: '정산서 무효로 풀린 시각',
  })
  releasedAt!: string | null;
}

export class PartnerSettlementAllocationResponseDto {
  @ApiProperty() id!: string;
  @ApiProperty() depositId!: string;
  @ApiProperty({ nullable: true, type: String }) depositNumber!: string | null;
  @ApiProperty() statementId!: string;
  @ApiProperty({ nullable: true, type: String }) statementNumber!:
    string | null;
  @ApiProperty() krwAmount!: string;
  @ApiProperty({ enum: PartnerSettlementAllocationStatus })
  status!: PartnerSettlementAllocationStatus;
  @ApiProperty() createdByUserId!: string;
  @ApiProperty() createdAt!: string;
  @ApiProperty({ nullable: true, type: String }) canceledAt!: string | null;
  @ApiProperty({ nullable: true, type: String }) canceledByUserId!:
    string | null;
  @ApiProperty({ nullable: true, type: String }) cancelReason!: string | null;

  static from(
    entity: PartnerSettlementAllocationEntity,
    numbers: {
      depositNumber?: string | null;
      statementNumber?: string | null;
    } = {},
  ): PartnerSettlementAllocationResponseDto {
    const dto = new PartnerSettlementAllocationResponseDto();
    dto.id = entity.id;
    dto.depositId = entity.depositId;
    dto.depositNumber = numbers.depositNumber ?? null;
    dto.statementId = entity.statementId;
    dto.statementNumber = numbers.statementNumber ?? null;
    dto.krwAmount = entity.krwAmount;
    dto.status = entity.status;
    dto.createdByUserId = entity.createdByUserId;
    dto.createdAt = entity.createdAt.toISOString();
    dto.canceledAt = entity.canceledAt?.toISOString() ?? null;
    dto.canceledByUserId = entity.canceledByUserId;
    dto.cancelReason = entity.cancelReason;
    return dto;
  }
}

export class PartnerSettlementEventResponseDto {
  @ApiProperty() id!: string;
  @ApiProperty({ enum: PartnerSettlementEntityType })
  entityType!: PartnerSettlementEntityType;
  @ApiProperty() entityId!: string;
  @ApiProperty({ enum: PartnerSettlementEventAction })
  action!: PartnerSettlementEventAction;
  @ApiProperty({ nullable: true, type: String }) fromStatus!: string | null;
  @ApiProperty({ nullable: true, type: String }) toStatus!: string | null;
  @ApiProperty({ nullable: true }) beforeData!: Record<string, unknown> | null;
  @ApiProperty({ nullable: true }) afterData!: Record<string, unknown> | null;
  @ApiProperty({ nullable: true, type: String }) reason!: string | null;
  @ApiProperty({ nullable: true, type: String, description: '스케줄러면 null' })
  actorUserId!: string | null;
  @ApiProperty() createdAt!: string;

  static from(
    entity: PartnerSettlementEventEntity,
  ): PartnerSettlementEventResponseDto {
    const dto = new PartnerSettlementEventResponseDto();
    dto.id = entity.id;
    dto.entityType = entity.entityType;
    dto.entityId = entity.entityId;
    dto.action = entity.action;
    dto.fromStatus = entity.fromStatus;
    dto.toStatus = entity.toStatus;
    dto.beforeData = entity.beforeData;
    dto.afterData = entity.afterData;
    dto.reason = entity.reason;
    dto.actorUserId = entity.actorUserId;
    dto.createdAt = entity.createdAt.toISOString();
    return dto;
  }
}

export class PartnerSettlementStatementDetailResponseDto extends PartnerSettlementStatementResponseDto {
  @ApiProperty({ type: [PartnerSettlementStatementItemResponseDto] })
  items!: PartnerSettlementStatementItemResponseDto[];

  @ApiProperty({ type: [PartnerSettlementAllocationResponseDto] })
  allocations!: PartnerSettlementAllocationResponseDto[];

  @ApiProperty({ type: [PartnerSettlementEventResponseDto] })
  events!: PartnerSettlementEventResponseDto[];
}

export class PartnerSettlementDepositFileResponseDto {
  @ApiProperty() id!: string;
  @ApiProperty({
    description:
      '관리자 다운로드 API 경로 (`/v1` 뒤, 인증 필요). 정적 공개 URL이 아니다',
    example:
      '/admin/partners/:partnerId/settlement-deposits/:depositId/files/:fileId',
  })
  url!: string;
  @ApiProperty() mimeType!: string;
  @ApiProperty() originalName!: string;
  @ApiProperty() sizeBytes!: number;
  @ApiProperty() uploadedByUserId!: string;
  @ApiProperty() createdAt!: string;

  static from(
    entity: PartnerSettlementDepositFileEntity,
    partnerId: string,
  ): PartnerSettlementDepositFileResponseDto {
    const dto = new PartnerSettlementDepositFileResponseDto();
    dto.id = entity.id;
    dto.url = `/admin/partners/${partnerId}/settlement-deposits/${entity.depositId}/files/${entity.id}`;
    dto.mimeType = entity.mimeType;
    dto.originalName = entity.originalName;
    dto.sizeBytes = entity.sizeBytes;
    dto.uploadedByUserId = entity.uploadedByUserId;
    dto.createdAt = entity.createdAt.toISOString();
    return dto;
  }
}

/** 실제 자금 반환 1건 */
export class PartnerSettlementRefundResponseDto {
  @ApiProperty() id!: string;
  @ApiProperty() krwAmount!: string;
  @ApiProperty() refundedAt!: string;
  @ApiProperty({ nullable: true, type: String, description: '송금 식별값' })
  reference!: string | null;
  @ApiProperty() reason!: string;
  @ApiProperty() recordedByUserId!: string;
  @ApiProperty() createdAt!: string;

  static from(
    entity: PartnerSettlementRefundEntity,
  ): PartnerSettlementRefundResponseDto {
    const dto = new PartnerSettlementRefundResponseDto();
    dto.id = entity.id;
    dto.krwAmount = entity.krwAmount;
    dto.refundedAt = entity.refundedAt.toISOString();
    dto.reference = entity.reference;
    dto.reason = entity.reason;
    dto.recordedByUserId = entity.recordedByUserId;
    dto.createdAt = entity.createdAt.toISOString();
    return dto;
  }
}

export class PartnerSettlementDepositResponseDto {
  @ApiProperty() id!: string;
  @ApiProperty() depositNumber!: string;
  @ApiProperty() partnerId!: string;
  @ApiProperty({ enum: PartnerSettlementDepositMethod })
  method!: PartnerSettlementDepositMethod;
  @ApiProperty({ enum: PartnerSettlementDepositSource })
  source!: PartnerSettlementDepositSource;
  @ApiProperty({ nullable: true, type: String }) externalReference!:
    string | null;
  @ApiProperty({ description: '정산에 인정하는 원화 금액' }) krwAmount!: string;
  @ApiProperty() depositedAt!: string;
  @ApiProperty({ enum: UsdtNetwork, nullable: true })
  network!: UsdtNetwork | null;
  @ApiProperty({ nullable: true, type: String }) txHash!: string | null;
  @ApiProperty({ nullable: true, type: Number }) eventIndex!: number | null;
  @ApiProperty({
    nullable: true,
    type: String,
    description: '실제 받은 USDT 수량',
  })
  assetAmount!: string | null;
  @ApiProperty({ nullable: true, type: String }) fromAddress!: string | null;
  @ApiProperty({ nullable: true, type: String }) toAddress!: string | null;
  @ApiProperty({
    nullable: true,
    type: String,
    description: '적용 환율 (1 USDT당 원)',
  })
  exchangeRate!: string | null;
  @ApiProperty({ nullable: true, type: String }) depositorName!: string | null;
  @ApiProperty({ nullable: true, type: String }) bankTransactionId!:
    string | null;
  @ApiProperty({ nullable: true, type: String }) memo!: string | null;
  @ApiProperty({ enum: PartnerSettlementDepositStatus })
  status!: PartnerSettlementDepositStatus;
  @ApiProperty() allocatedKrwAmount!: string;
  @ApiProperty() refundedKrwAmount!: string;
  @ApiProperty({
    description: '배분·반환되지 않은 금액 (초과 입금 포함). 취소면 0',
  })
  unallocatedKrwAmount!: string;
  @ApiProperty() recordedByUserId!: string;
  @ApiProperty({ nullable: true, type: String }) canceledAt!: string | null;
  @ApiProperty({ nullable: true, type: String }) canceledByUserId!:
    string | null;
  @ApiProperty({ nullable: true, type: String }) cancelReason!: string | null;
  @ApiProperty() createdAt!: string;

  static from(
    entity: PartnerSettlementDepositEntity,
  ): PartnerSettlementDepositResponseDto {
    const dto = new PartnerSettlementDepositResponseDto();
    dto.id = entity.id;
    dto.depositNumber = entity.depositNumber;
    dto.partnerId = entity.partnerId;
    dto.method = entity.method;
    dto.source = entity.source;
    dto.externalReference = entity.externalReference;
    dto.krwAmount = entity.krwAmount;
    dto.depositedAt = entity.depositedAt.toISOString();
    dto.network = entity.network;
    dto.txHash = entity.txHash;
    dto.eventIndex = entity.eventIndex;
    dto.assetAmount = entity.assetAmount;
    dto.fromAddress = entity.fromAddress;
    dto.toAddress = entity.toAddress;
    dto.exchangeRate = entity.exchangeRate;
    dto.depositorName = entity.depositorName;
    dto.bankTransactionId = entity.bankTransactionId;
    dto.memo = entity.memo;
    dto.status = entity.status;
    dto.allocatedKrwAmount = entity.allocatedKrwAmount;
    dto.refundedKrwAmount = entity.refundedKrwAmount;
    dto.unallocatedKrwAmount =
      entity.status === PartnerSettlementDepositStatus.CANCELED
        ? '0'
        : subAmount(
            subAmount(entity.krwAmount, entity.allocatedKrwAmount),
            entity.refundedKrwAmount,
          );
    dto.recordedByUserId = entity.recordedByUserId;
    dto.canceledAt = entity.canceledAt?.toISOString() ?? null;
    dto.canceledByUserId = entity.canceledByUserId;
    dto.cancelReason = entity.cancelReason;
    dto.createdAt = entity.createdAt.toISOString();
    return dto;
  }
}

export class PartnerSettlementDepositDetailResponseDto extends PartnerSettlementDepositResponseDto {
  @ApiProperty({ type: [PartnerSettlementDepositFileResponseDto] })
  files!: PartnerSettlementDepositFileResponseDto[];

  @ApiProperty({ type: [PartnerSettlementAllocationResponseDto] })
  allocations!: PartnerSettlementAllocationResponseDto[];

  @ApiProperty({ type: [PartnerSettlementRefundResponseDto] })
  refunds!: PartnerSettlementRefundResponseDto[];

  @ApiProperty({ type: [PartnerSettlementEventResponseDto] })
  events!: PartnerSettlementEventResponseDto[];
}

export type PartnerSettlementPage<T> = {
  items: T[];
  pagination: PaginationMeta;
};
