import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

import { BuyMatchType } from '../../orders/domain/enums/buy-match-type.enum';
import { BuyOrderStatus } from '../../orders/domain/enums/buy-order-status.enum';
import { TradeStatus } from '../../trades/domain/enums/trade-status.enum';
import { TradeRequestOrigin } from '../domain/enums/trade-request-origin.enum';
import { TradeRequestRejectionReason } from '../domain/enums/trade-request-rejection-reason.enum';
import { TradeRequestStatus } from '../domain/enums/trade-request-status.enum';
import { TradeRequestEntity } from '../infrastructure/entities/trade-request.entity';

/** Apply·레거시 /match body 공통 필드. 즉시 match 본문은 B12에서 삭제. */
export class MatchBuyOrderDto {
  @ApiProperty({ format: 'uuid' })
  @IsString()
  @MinLength(36)
  @MaxLength(36)
  sellOrderId!: string;

  @ApiProperty({ enum: BuyMatchType })
  @IsEnum(BuyMatchType)
  expectedMatchType!: BuyMatchType;

  @ApiProperty({
    description: '후보 조회 시점의 판매 remaining (bigint string)',
    example: '500000',
  })
  @IsString()
  @MinLength(1)
  @MaxLength(20)
  @Matches(/^[1-9]\d*$/)
  expectedCoinAmount!: string;
}

/** 거래소 판매글 요청 — 판매 잔량 전체를 정확 매칭으로 요청한다 */
export class CreateMarketTradeRequestDto {
  @ApiProperty({ format: 'uuid' })
  @IsString()
  @MinLength(36)
  @MaxLength(36)
  sellOrderId!: string;

  @ApiProperty({
    description: '목록 조회 시점의 판매 remaining (bigint string)',
    example: '500000',
  })
  @IsString()
  @MinLength(1)
  @MaxLength(20)
  @Matches(/^[1-9]\d*$/)
  expectedCoinAmount!: string;
}

export class ApplyBuyOrderDto extends MatchBuyOrderDto {
  /**
   * B8: 클라이언트 값은 무시한다. 공개 Apply는 항상 MATCHING.
   * MARKET는 `POST /buy-orders/market-request`만 서버에서 설정.
   * @deprecated 하위 호환용. 전송해도 반영되지 않음.
   */
  @ApiPropertyOptional({
    enum: TradeRequestOrigin,
    deprecated: true,
    description:
      '무시됨(B8). Apply는 MATCHING, 거래소는 market-request가 MARKET을 서버 설정.',
  })
  @IsOptional()
  @IsEnum(TradeRequestOrigin)
  origin?: TradeRequestOrigin;
}

export class MatchResultDto {
  @ApiProperty({ enum: BuyMatchType })
  type!: BuyMatchType;

  @ApiProperty({ description: 'bigint string' })
  coinAmount!: string;
}

/** @deprecated 레거시 /match 응답. B12 이후 본문 없음·HTTP 410만. 타입 잔존은 호환용. */
export class MatchBuyOrderResponseDto {
  @ApiProperty()
  buyOrderId!: string;

  @ApiProperty()
  tradeId!: string;

  @ApiProperty({ type: MatchResultDto })
  match!: MatchResultDto;

  @ApiProperty({ enum: TradeStatus })
  tradeStatus!: TradeStatus;
}

export class ApplyBuyOrderResponseDto {
  @ApiProperty()
  tradeRequestId!: string;

  @ApiProperty()
  buyOrderId!: string;

  @ApiProperty({ enum: TradeRequestStatus })
  status!: TradeRequestStatus;

  @ApiProperty()
  expiresAt!: Date;

  @ApiProperty({ type: MatchResultDto })
  match!: MatchResultDto;

  static from(request: TradeRequestEntity): ApplyBuyOrderResponseDto {
    const dto = new ApplyBuyOrderResponseDto();
    dto.tradeRequestId = request.id;
    dto.buyOrderId = request.buyOrderId;
    dto.status = request.status;
    dto.expiresAt = request.expiresAt;
    dto.match = {
      type: request.matchType,
      coinAmount: request.requestedCoinAmount,
    };
    return dto;
  }
}

export class AcceptTradeRequestResponseDto {
  @ApiProperty()
  tradeRequestId!: string;

  @ApiProperty()
  tradeId!: string;

  @ApiProperty({ enum: TradeStatus })
  tradeStatus!: TradeStatus;

  @ApiProperty({ type: MatchResultDto })
  match!: MatchResultDto;
}

export class RejectTradeRequestDto {
  @ApiProperty({ enum: TradeRequestRejectionReason })
  @IsEnum(TradeRequestRejectionReason)
  reasonCode!: TradeRequestRejectionReason;
}

/** 판매자 수락 판단용 구매자 신뢰 요약 */
export class TradeRequestBuyerSummaryDto {
  @ApiProperty({ example: '테**' })
  nicknameMasked!: string;

  @ApiProperty({ description: 'COMPLETED 거래 수' })
  completedTradeCount!: number;

  @ApiPropertyOptional({
    nullable: true,
    description:
      '0~100. floor(completed / (completed + 구매자 귀책 취소) * 100). 구매자 귀책 취소 = 입금 전 구매자 취소·입금 시한 초과 후 미입금 확정. 판매자 취소·합의·분쟁 강제 취소는 제외. 분모 0이면 null',
  })
  completionRate!: number | null;
}

export class TradeRequestResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  buyOrderId!: string;

  @ApiProperty()
  sellOrderId!: string;

  @ApiProperty({ enum: TradeRequestStatus })
  status!: TradeRequestStatus;

  @ApiProperty({ enum: TradeRequestOrigin })
  origin!: TradeRequestOrigin;

  @ApiProperty({ type: MatchResultDto })
  match!: MatchResultDto;

  @ApiProperty()
  expiresAt!: Date;

  @ApiPropertyOptional({ nullable: true })
  tradeId!: string | null;

  @ApiPropertyOptional({
    enum: TradeRequestRejectionReason,
    nullable: true,
  })
  rejectionReasonCode!: TradeRequestRejectionReason | null;

  @ApiProperty({ type: TradeRequestBuyerSummaryDto })
  buyer!: TradeRequestBuyerSummaryDto;

  static from(
    request: TradeRequestEntity,
    tradeId: string | null,
    buyer: TradeRequestBuyerSummaryDto,
  ): TradeRequestResponseDto {
    const dto = new TradeRequestResponseDto();
    dto.id = request.id;
    dto.buyOrderId = request.buyOrderId;
    dto.sellOrderId = request.sellOrderId;
    dto.status = request.status;
    dto.origin = request.origin ?? TradeRequestOrigin.MATCHING;
    dto.match = {
      type: request.matchType,
      coinAmount: request.requestedCoinAmount,
    };
    dto.expiresAt = request.expiresAt;
    dto.tradeId = tradeId;
    dto.rejectionReasonCode = request.rejectionReasonCode;
    dto.buyer = buyer;
    return dto;
  }
}

export class MatchingStatusTradeRequestDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ enum: TradeRequestStatus })
  status!: TradeRequestStatus;

  @ApiProperty()
  expiresAt!: Date;
}

export class CandidateSellerDto {
  @ApiProperty()
  nicknameMasked!: string;

  @ApiProperty()
  completedTradeCount!: number;
}

export class MatchingCandidateItemDto {
  @ApiProperty()
  sellOrderId!: string;

  @ApiProperty({ enum: BuyMatchType })
  matchType!: BuyMatchType;

  @ApiProperty({ description: '판매 remaining (bigint string)' })
  coinAmount!: string;

  @ApiProperty({
    description: 'buy 요청액 대비 차이 (sell - buy, bigint string)',
  })
  differenceAmount!: string;

  @ApiProperty({ type: CandidateSellerDto })
  seller!: CandidateSellerDto;

  @ApiProperty()
  createdAt!: Date;
}

export class CandidateBuyOrderDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ enum: BuyOrderStatus })
  status!: BuyOrderStatus;

  @ApiProperty({ description: 'bigint string' })
  requestedCoinAmount!: string;
}

export class CandidateSummaryDto {
  @ApiProperty()
  exactCount!: number;

  @ApiProperty()
  nearCount!: number;

  @ApiProperty()
  updatedAt!: Date;
}

export class MatchingCandidatesResponseDto {
  @ApiProperty({ type: CandidateBuyOrderDto })
  buyOrder!: CandidateBuyOrderDto;

  @ApiProperty({ type: CandidateSummaryDto })
  summary!: CandidateSummaryDto;

  @ApiProperty({ type: [MatchingCandidateItemDto] })
  candidates!: MatchingCandidateItemDto[];

  @ApiPropertyOptional({ nullable: true })
  nextCursor!: string | null;
}

export class SearchMatchingCandidatesDto {
  @ApiProperty({ enum: BuyMatchType })
  @IsEnum(BuyMatchType)
  type!: BuyMatchType;

  @ApiPropertyOptional({ default: 20, maximum: 50 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number;

  @ApiPropertyOptional({ description: 'keyset cursor' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  cursor?: string;
}

export class MatchingStatusCandidateSummaryDto {
  @ApiProperty()
  exactCount!: number;

  @ApiProperty()
  nearCount!: number;
}

export class MatchingStatusResponseDto {
  @ApiProperty()
  buyOrderId!: string;

  /** @deprecated use buyOrderId */
  @ApiProperty()
  orderId!: string;

  @ApiProperty({ enum: BuyOrderStatus })
  status!: BuyOrderStatus;

  /** @deprecated Browse+Select에서는 rematch 횟수가 아님 */
  @ApiProperty()
  attemptCount!: number;

  @ApiProperty()
  matched!: boolean;

  @ApiPropertyOptional({ nullable: true })
  tradeId!: string | null;

  @ApiPropertyOptional({
    type: MatchingStatusCandidateSummaryDto,
    nullable: true,
  })
  candidateSummary!: MatchingStatusCandidateSummaryDto | null;

  @ApiPropertyOptional({
    type: MatchingStatusTradeRequestDto,
    nullable: true,
  })
  tradeRequest!: MatchingStatusTradeRequestDto | null;
}
