import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

import { PartnerExchangeStatus } from '../domain/enums/partner-exchange-status.enum';
import { PartnerExchangeType } from '../domain/enums/partner-exchange-type.enum';
import { PartnerFeeAccrualStatus } from '../domain/enums/partner-fee-accrual-status.enum';
import { PartnerMemberRole } from '../domain/enums/partner-member-role.enum';
import { PartnerStatus } from '../domain/enums/partner-status.enum';
import { PartnerExchangeEntity } from '../infrastructure/entities/partner-exchange.entity';
import { PartnerFeeAccrualEntity } from '../infrastructure/entities/partner-fee-accrual.entity';
import { PartnerEntity } from '../infrastructure/entities/partner.entity';

export class PartnerPortalMeResponseDto {
  @ApiProperty()
  partnerId!: string;

  @ApiProperty()
  partnerCode!: string;

  @ApiProperty()
  partnerName!: string;

  @ApiProperty({ enum: PartnerStatus })
  partnerStatus!: PartnerStatus;

  @ApiProperty()
  memberId!: string;

  @ApiProperty({ enum: PartnerMemberRole })
  memberRole!: PartnerMemberRole;

  static from(
    partner: PartnerEntity,
    memberId: string,
    memberRole: PartnerMemberRole,
  ): PartnerPortalMeResponseDto {
    const dto = new PartnerPortalMeResponseDto();
    dto.partnerId = partner.id;
    dto.partnerCode = partner.code;
    dto.partnerName = partner.name;
    dto.partnerStatus = partner.status;
    dto.memberId = memberId;
    dto.memberRole = memberRole;
    return dto;
  }
}

/** 동기 CHARGE/REDEEM 전에 Admin·포털이 미리 보는 준비 상태 */
export class PartnerDashboardSetupDto {
  @ApiProperty({ description: '활성 업체 자산 1개 이상' })
  assetReady!: boolean;

  @ApiProperty({ description: '현재 적용 가능한 활성 수수료 정책 1개 이상' })
  feePolicyReady!: boolean;

  @ApiProperty({ example: '0' })
  availableBalance!: string;

  @ApiProperty({ example: '0' })
  creditLimit!: string;

  @ApiProperty({
    example: '0',
    description: '추가로 REDEEM 가능한 여력 (available + creditLimit - locked)',
  })
  remainingCredit!: string;
}

export class PartnerPortalDashboardResponseDto {
  @ApiProperty()
  partnerId!: string;

  @ApiProperty()
  partnerCode!: string;

  @ApiProperty()
  partnerName!: string;

  @ApiProperty({ enum: PartnerStatus })
  partnerStatus!: PartnerStatus;

  @ApiProperty({ description: "'오늘' 기준 시간대", example: 'Asia/Seoul' })
  timezone!: string;

  @ApiProperty({
    description: "'오늘' KST 날짜 (YYYY-MM-DD)",
    example: '2026-12-09',
  })
  todayDate!: string;

  @ApiProperty({ description: '오늘(KST 일자) 발생 수수료 합' })
  todayFeeAmount!: string;

  @ApiProperty({ description: '누적(ACCRUED+SETTLED) 수수료 합' })
  cumulativeFeeAmount!: string;

  @ApiProperty({
    description:
      '미정산(ACCRUED) 수수료 합 — 일부 입금된 정산서의 입금분도 포함한다. 받을 돈은 unbilledFeeAmount + statementDueAmount',
  })
  accruedFeeAmount!: string;

  @ApiProperty({ description: '정산서에 아직 담기지 않은 수수료 합' })
  unbilledFeeAmount!: string;

  @ApiProperty({
    description: '발행된 정산서(VOID 제외)의 미납 합 (정산금 - 입금)',
  })
  statementDueAmount!: string;

  @ApiProperty({ description: '오늘 완료된 CHARGE 건수' })
  todayChargeCount!: number;

  @ApiProperty({ description: '오늘 완료된 REDEEM 건수' })
  todayRedeemCount!: number;

  @ApiProperty({ description: '오늘 완료된 CHARGE 금액 합' })
  todayChargeAmount!: string;

  @ApiProperty({ description: '오늘 완료된 REDEEM 금액 합' })
  todayRedeemAmount!: string;

  @ApiPropertyOptional({
    nullable: true,
    description: '현재 유효한 활성 수수료 정책 id',
  })
  activeFeePolicyId!: string | null;

  @ApiPropertyOptional({
    nullable: true,
    description:
      '전체 대상 정책 우선으로 고른 대표 요율. 대상별 요율은 charge/redeemFeeRateBps',
  })
  activeFeeRateBps!: number | null;

  @ApiPropertyOptional({
    nullable: true,
    description: '지금 충전에 적용되는 요율(bps) — 실행과 같은 정책 선택',
  })
  chargeFeeRateBps!: number | null;

  @ApiPropertyOptional({
    nullable: true,
    description: '지금 환전에 적용되는 요율(bps) — 실행과 같은 정책 선택',
  })
  redeemFeeRateBps!: number | null;

  @ApiProperty({ type: PartnerDashboardSetupDto })
  setup!: PartnerDashboardSetupDto;
}

export class PartnerExchangeResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  exchangeNumber!: string;

  @ApiProperty({ enum: PartnerExchangeType })
  exchangeType!: PartnerExchangeType;

  @ApiProperty()
  amount!: string;

  @ApiProperty({ enum: PartnerExchangeStatus })
  status!: PartnerExchangeStatus;

  @ApiProperty()
  userId!: string;

  @ApiPropertyOptional({ nullable: true })
  partnerTransactionId!: string | null;

  @ApiProperty()
  requestedAt!: string;

  @ApiPropertyOptional({ nullable: true })
  completedAt!: string | null;

  @ApiPropertyOptional({ nullable: true })
  failedAt!: string | null;

  @ApiPropertyOptional({ nullable: true })
  failureCode!: string | null;

  @ApiPropertyOptional({ nullable: true })
  failureMessage!: string | null;

  static from(entity: PartnerExchangeEntity): PartnerExchangeResponseDto {
    const dto = new PartnerExchangeResponseDto();
    dto.id = entity.id;
    dto.exchangeNumber = entity.exchangeNumber;
    dto.exchangeType = entity.exchangeType;
    dto.amount = entity.amount;
    dto.status = entity.status;
    dto.userId = entity.userId;
    dto.partnerTransactionId = entity.partnerTransactionId;
    dto.requestedAt = entity.requestedAt.toISOString();
    dto.completedAt = entity.completedAt?.toISOString() ?? null;
    dto.failedAt = entity.failedAt?.toISOString() ?? null;
    dto.failureCode = entity.failureCode;
    dto.failureMessage = entity.failureMessage;
    return dto;
  }
}

export class PartnerFeeAccrualResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  partnerExchangeId!: string;

  @ApiProperty()
  feePolicyId!: string;

  @ApiProperty({ enum: PartnerExchangeType })
  exchangeType!: PartnerExchangeType;

  @ApiProperty()
  grossAmount!: string;

  @ApiProperty()
  feeRateBps!: number;

  @ApiProperty()
  fixedFeeAmount!: string;

  @ApiProperty()
  percentageFeeAmount!: string;

  @ApiProperty()
  totalFeeAmount!: string;

  @ApiProperty({ enum: PartnerFeeAccrualStatus })
  status!: PartnerFeeAccrualStatus;

  @ApiProperty()
  accruedAt!: string;

  @ApiPropertyOptional({ nullable: true })
  settledAt!: string | null;

  @ApiPropertyOptional({
    nullable: true,
    description: '연결된 전환 번호 (join 시)',
  })
  exchangeNumber!: string | null;

  @ApiPropertyOptional({
    nullable: true,
    description: '지금 귀속된 정산서 id (AD-7 B, 아직 정산서 전이면 null)',
  })
  statementId!: string | null;

  @ApiPropertyOptional({
    nullable: true,
    description: '지금 귀속된 정산서 번호',
  })
  statementNumber!: string | null;

  static from(
    entity: PartnerFeeAccrualEntity,
    exchangeNumber?: string | null,
    statement?: { id: string; statementNumber: string } | null,
  ): PartnerFeeAccrualResponseDto {
    const dto = new PartnerFeeAccrualResponseDto();
    dto.id = entity.id;
    dto.partnerExchangeId = entity.partnerExchangeId;
    dto.feePolicyId = entity.feePolicyId;
    dto.exchangeType = entity.exchangeType;
    dto.grossAmount = entity.grossAmount;
    dto.feeRateBps = entity.feeRateBps;
    dto.fixedFeeAmount = entity.fixedFeeAmount;
    dto.percentageFeeAmount = entity.percentageFeeAmount;
    dto.totalFeeAmount = entity.totalFeeAmount;
    dto.status = entity.status;
    dto.accruedAt = entity.accruedAt.toISOString();
    dto.settledAt = entity.settledAt?.toISOString() ?? null;
    dto.exchangeNumber = exchangeNumber ?? null;
    dto.statementId = statement?.id ?? null;
    dto.statementNumber = statement?.statementNumber ?? null;
    return dto;
  }
}
