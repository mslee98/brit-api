import { ApiProperty } from '@nestjs/swagger';

import {
  DashboardCountAmountDto,
  DashboardPreviousRangeDto,
  DashboardRangeDto,
} from './dashboard-common.dto';

export class LimitedPolicyContractRatesDto {
  @ApiProperty({ nullable: true, type: Number, required: false })
  CHARGE?: number | null;

  @ApiProperty({ nullable: true, type: Number, required: false })
  REDEEM?: number | null;
}

export class LimitedPolicyEffectDto {
  @ApiProperty({
    type: DashboardCountAmountDto,
    description: '정책 기간(지금까지) 완료 전환',
  })
  during!: DashboardCountAmountDto;

  @ApiProperty({
    type: DashboardCountAmountDto,
    description: '바로 앞 같은 길이 기간 완료 전환',
  })
  before!: DashboardCountAmountDto;
}

export class LimitedPolicyItemDto {
  @ApiProperty()
  policyId!: string;

  @ApiProperty()
  partnerId!: string;

  @ApiProperty()
  partnerName!: string;

  @ApiProperty({ enum: ['CHARGE', 'REDEEM', 'ALL'] })
  target!: string;

  @ApiProperty()
  rateBps!: number;

  @ApiProperty({
    type: LimitedPolicyContractRatesDto,
    description: '시작 시각의 계약 요율 (대상별, 없으면 null)',
  })
  contractRates!: LimitedPolicyContractRatesDto;

  @ApiProperty()
  effectiveFrom!: string;

  @ApiProperty()
  effectiveTo!: string;

  @ApiProperty({ description: '남은 날 (올림). 끝났으면 0' })
  remainingDays!: number;

  @ApiProperty({
    nullable: true,
    type: String,
    description: '정책 등록 사유 (감사 로그)',
  })
  reason!: string | null;

  @ApiProperty({ description: '조회 기간 안에서 이 정책으로 발생한 수수료' })
  fee!: string;

  @ApiProperty({ description: '조회 기간 안의 프로모션 할인 (비용)' })
  cost!: string;

  @ApiProperty({ description: '그 시각 계약이 없어 할인을 셀 수 없는 건' })
  unknownCount!: number;

  @ApiProperty({
    type: LimitedPolicyEffectDto,
    description: '참고 — 인과가 아니라 단순 비교',
  })
  effect!: LimitedPolicyEffectDto;
}

export class PartnerDashboardLimitedPoliciesResponseDto {
  @ApiProperty({ type: DashboardRangeDto })
  range!: DashboardRangeDto;

  @ApiProperty({ type: DashboardPreviousRangeDto, nullable: true })
  previousRange!: DashboardPreviousRangeDto | null;

  @ApiProperty()
  asOf!: string;

  @ApiProperty({
    type: [LimitedPolicyItemDto],
    description: '조회 기간과 겹치는 기간 한정 정책, 끝나는 순',
  })
  items!: LimitedPolicyItemDto[];
}
