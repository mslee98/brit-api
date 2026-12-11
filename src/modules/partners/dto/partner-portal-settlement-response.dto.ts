import { ApiProperty } from '@nestjs/swagger';

import { PaginationMeta } from '../../../common/dto/pagination-query.dto';
import { PartnerExchangeType } from '../domain/enums/partner-exchange-type.enum';
import { PartnerSettlementAllocationStatus } from '../domain/enums/partner-settlement-allocation-status.enum';
import { PartnerSettlementStatementStatus } from '../domain/enums/partner-settlement-statement-status.enum';
import {
  PartnerSettlementStatementDetailResponseDto,
  PartnerSettlementStatementResponseDto,
} from './partner-settlement-response.dto';

/** 업체 포털 정산서 — 관리자 id·정책 원본·무효 사유 같은 운영 정보는 내보내지 않는다 */
export class PartnerPortalSettlementStatementDto {
  @ApiProperty() id!: string;
  @ApiProperty() statementNumber!: string;
  @ApiProperty() periodStart!: string;
  @ApiProperty({ description: '제외 경계' }) periodEnd!: string;
  @ApiProperty({ description: '입금 기한' }) dueAt!: string;
  @ApiProperty({ description: '당기 건수' }) currentCount!: number;
  @ApiProperty({ description: '당기 수수료' }) currentAmount!: string;
  @ApiProperty({ description: '이월 건수' }) carriedCount!: number;
  @ApiProperty({ description: '이월 수수료' }) carriedAmount!: string;
  @ApiProperty() totalAmount!: string;
  @ApiProperty() paidAmount!: string;
  @ApiProperty() outstandingAmount!: string;
  @ApiProperty({ enum: PartnerSettlementStatementStatus })
  status!: PartnerSettlementStatementStatus;
  @ApiProperty() isOverdue!: boolean;
  @ApiProperty({ nullable: true, type: String }) paidAt!: string | null;
  @ApiProperty() createdAt!: string;

  static from(
    source: PartnerSettlementStatementResponseDto,
  ): PartnerPortalSettlementStatementDto {
    const dto = new PartnerPortalSettlementStatementDto();
    dto.id = source.id;
    dto.statementNumber = source.statementNumber;
    dto.periodStart = source.periodStart;
    dto.periodEnd = source.periodEnd;
    dto.dueAt = source.dueAt;
    dto.currentCount = source.currentCount;
    dto.currentAmount = source.currentAmount;
    dto.carriedCount = source.carriedCount;
    dto.carriedAmount = source.carriedAmount;
    dto.totalAmount = source.totalAmount;
    dto.paidAmount = source.paidAmount;
    dto.outstandingAmount = source.outstandingAmount;
    dto.status = source.status;
    dto.isOverdue = source.isOverdue;
    dto.paidAt = source.paidAt;
    dto.createdAt = source.createdAt;
    return dto;
  }
}

export class PartnerPortalSettlementItemDto {
  @ApiProperty({ nullable: true, type: String }) exchangeNumber!: string | null;
  @ApiProperty({ enum: PartnerExchangeType })
  exchangeType!: PartnerExchangeType;
  @ApiProperty() feeAmount!: string;
  @ApiProperty({ description: '수수료 최초 발생 시각' }) accruedAt!: string;
  @ApiProperty({ description: '이전 기간에서 넘어온 수수료' })
  isCarriedOver!: boolean;
}

export class PartnerPortalSettlementPaymentDto {
  @ApiProperty({ description: '이 정산서에 반영된 입금액(원)' })
  krwAmount!: string;
  @ApiProperty({ description: '반영 시각' }) appliedAt!: string;
}

export class PartnerPortalSettlementStatementDetailDto extends PartnerPortalSettlementStatementDto {
  @ApiProperty({ type: [PartnerPortalSettlementItemDto] })
  items!: PartnerPortalSettlementItemDto[];

  @ApiProperty({
    type: [PartnerPortalSettlementPaymentDto],
    description: '취소되지 않은 입금 반영만',
  })
  payments!: PartnerPortalSettlementPaymentDto[];

  static fromDetail(
    source: PartnerSettlementStatementDetailResponseDto,
  ): PartnerPortalSettlementStatementDetailDto {
    const dto = Object.assign(
      new PartnerPortalSettlementStatementDetailDto(),
      PartnerPortalSettlementStatementDto.from(source),
    );
    dto.items = source.items
      .filter((item) => item.releasedAt == null)
      .map((item) => ({
        exchangeNumber: item.exchangeNumber,
        exchangeType: item.exchangeType,
        feeAmount: item.feeAmount,
        accruedAt: item.accruedAt,
        isCarriedOver: item.isCarriedOver,
      }));
    dto.payments = source.allocations
      .filter(
        (allocation) =>
          allocation.status === PartnerSettlementAllocationStatus.ACTIVE,
      )
      .map((allocation) => ({
        krwAmount: allocation.krwAmount,
        appliedAt: allocation.createdAt,
      }));
    return dto;
  }
}

export type PartnerPortalSettlementStatementPage = {
  items: PartnerPortalSettlementStatementDto[];
  pagination: PaginationMeta;
};
