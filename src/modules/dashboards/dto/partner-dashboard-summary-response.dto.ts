import { ApiProperty } from '@nestjs/swagger';

import {
  DashboardAmountValueDto,
  DashboardCountAmountDto,
  DashboardCountValueDto,
  DashboardNullableAmountValueDto,
  DashboardPreviousRangeDto,
  DashboardRangeDto,
  DashboardRatioValueDto,
} from './dashboard-common.dto';

export class FeeByTypeDto {
  @ApiProperty()
  CHARGE!: string;

  @ApiProperty()
  REDEEM!: string;
}

export class FeeUnknownDto {
  @ApiProperty()
  count!: number;

  @ApiProperty()
  grossAmount!: string;
}

export class FeeUnclassifiedDto extends FeeUnknownDto {
  @ApiProperty()
  fee!: string;
}

export class FeeShareDto {
  @ApiProperty()
  grossAmount!: string;

  @ApiProperty()
  fee!: string;
}

/** 수익 (p0-admin-dashboard.md §4.1·§4.2). 모두 accrued_at 기준, VOID 제외 */
export class PartnerDashboardFeesDto {
  @ApiProperty({
    type: DashboardAmountValueDto,
    description: '실제 발생 수수료 (건별 스냅샷 합)',
  })
  accrued!: DashboardAmountValueDto;

  @ApiProperty({ type: FeeByTypeDto })
  byType!: FeeByTypeDto;

  @ApiProperty({
    type: DashboardAmountValueDto,
    description: '계약 기준 수수료 = 실제 + 프로모션 할인',
  })
  contractBasis!: DashboardAmountValueDto;

  @ApiProperty({
    type: DashboardAmountValueDto,
    description: '그 시각 계약 정책 대비 할인 (기간 한정 건만)',
  })
  promotionDiscount!: DashboardAmountValueDto;

  @ApiProperty({
    type: FeeUnknownDto,
    description: '기간 한정 건 중 그 시각 계약 정책이 없는 건',
  })
  promotionDiscountUnknown!: FeeUnknownDto;

  @ApiProperty({
    type: FeeUnclassifiedDto,
    description: '비활성 정책으로 발생 — 계약/프로모션 구분 불가',
  })
  unclassified!: FeeUnclassifiedDto;

  @ApiProperty({
    type: FeeShareDto,
    description: '기간 한정 정책으로 발생한 몫',
  })
  limitedPolicyShare!: FeeShareDto;

  @ApiProperty()
  percentagePart!: string;

  @ApiProperty()
  fixedPart!: string;

  @ApiProperty({ type: DashboardAmountValueDto, description: 'VOID 합계' })
  voided!: DashboardAmountValueDto;

  @ApiProperty({
    type: DashboardRatioValueDto,
    description: '발생 수수료 / 원금 (bps, 가중 평균)',
  })
  effectiveRateBps!: DashboardRatioValueDto;

  @ApiProperty({
    type: DashboardNullableAmountValueDto,
    description: '발생 수수료 / 발생 건수 (버림). 건이 없으면 null',
  })
  avgFeePerExchange!: DashboardNullableAmountValueDto;
}

export class ExchangeTypeSummaryDto {
  @ApiProperty({ type: DashboardCountValueDto })
  completedCount!: DashboardCountValueDto;

  @ApiProperty({ type: DashboardAmountValueDto })
  completedAmount!: DashboardAmountValueDto;

  @ApiProperty({ type: DashboardCountValueDto })
  failedCount!: DashboardCountValueDto;

  @ApiProperty({
    type: DashboardCountAmountDto,
    description: '지금 RECONCILIATION_REQUIRED (기간 무관)',
  })
  reconciliationRequired!: DashboardCountAmountDto;
}

export class PartnerDashboardExchangesDto {
  @ApiProperty({ type: ExchangeTypeSummaryDto })
  CHARGE!: ExchangeTypeSummaryDto;

  @ApiProperty({ type: ExchangeTypeSummaryDto })
  REDEEM!: ExchangeTypeSummaryDto;

  @ApiProperty({
    type: DashboardAmountValueDto,
    description: '충전 원금 − 환전 원금 (음수 가능)',
  })
  netFlow!: DashboardAmountValueDto;

  @ApiProperty({
    type: DashboardRatioValueDto,
    description: '요청 → 완료 중앙값 (초)',
  })
  durationMedianSeconds!: DashboardRatioValueDto;
}

/** 기간 내 생성된 Intent 코호트의 지금 상태 */
export class PartnerDashboardIntentsDto {
  @ApiProperty()
  created!: number;

  @ApiProperty()
  authorized!: number;

  @ApiProperty()
  completed!: number;

  @ApiProperty()
  expired!: number;

  @ApiProperty()
  cancelled!: number;

  @ApiProperty()
  failed!: number;

  @ApiProperty({ description: '만료·취소·실패 Intent의 fee_amount 합 (추정)' })
  missedFeeEstimate!: string;
}

export class PartnerDashboardUsersDto {
  @ApiProperty({
    type: DashboardCountValueDto,
    description: '기간 내 완료 전환 회원 수',
  })
  active!: DashboardCountValueDto;

  @ApiProperty({ description: '지금 연결(ACTIVE) 회원 수' })
  linkedTotal!: number;

  @ApiProperty({ type: DashboardCountValueDto })
  newLinks!: DashboardCountValueDto;
}

export class PartnerDashboardSummaryResponseDto {
  @ApiProperty({ type: DashboardRangeDto })
  range!: DashboardRangeDto;

  @ApiProperty({ type: DashboardPreviousRangeDto, nullable: true })
  previousRange!: DashboardPreviousRangeDto | null;

  @ApiProperty({ description: '집계 시각' })
  asOf!: string;

  @ApiProperty({ nullable: true, type: String })
  partnerId!: string | null;

  @ApiProperty({ type: PartnerDashboardFeesDto })
  fees!: PartnerDashboardFeesDto;

  @ApiProperty({ type: PartnerDashboardExchangesDto })
  exchanges!: PartnerDashboardExchangesDto;

  @ApiProperty({ type: PartnerDashboardIntentsDto })
  intents!: PartnerDashboardIntentsDto;

  @ApiProperty({ type: PartnerDashboardUsersDto })
  users!: PartnerDashboardUsersDto;
}
