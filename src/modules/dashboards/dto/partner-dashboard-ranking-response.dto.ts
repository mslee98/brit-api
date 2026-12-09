import { ApiProperty } from '@nestjs/swagger';

import { PartnerStatus } from '../../partners/domain/enums/partner-status.enum';
import { PartnerRankingSort } from '../domain/enums/partner-ranking-sort.enum';
import {
  DashboardCountAmountDto,
  DashboardPreviousRangeDto,
  DashboardRangeDto,
} from './dashboard-common.dto';
import { PartnerRateDto } from './partner-dashboard-rates-response.dto';

export class PartnerRankingRatesDto {
  @ApiProperty({ type: PartnerRateDto, nullable: true })
  CHARGE!: PartnerRateDto | null;

  @ApiProperty({ type: PartnerRateDto, nullable: true })
  REDEEM!: PartnerRateDto | null;
}

/** 업체 한 줄 또는 합계 행. 비율은 bps, 분모 0이면 null */
export class PartnerRankingFiguresDto {
  @ApiProperty({ type: DashboardCountAmountDto, description: '완료 충전' })
  charge!: DashboardCountAmountDto;

  @ApiProperty({ type: DashboardCountAmountDto, description: '완료 환전' })
  redeem!: DashboardCountAmountDto;

  @ApiProperty({ description: '발생 수수료 (VOID 제외)' })
  fee!: string;

  @ApiProperty({
    nullable: true,
    type: Number,
    description: '발생 수수료 / 원금',
  })
  effectiveRateBps!: number | null;

  @ApiProperty({ description: '그 시각 계약 대비 프로모션 할인' })
  promotionDiscount!: string;

  @ApiProperty({ description: '실패 확정 건수' })
  failedCount!: number;

  @ApiProperty({
    nullable: true,
    type: Number,
    description: '완료 / (완료 + 실패)',
  })
  completionRateBps!: number | null;

  @ApiProperty({
    type: DashboardCountAmountDto,
    description: '지금 결과 확인 대기',
  })
  reconciliationRequired!: DashboardCountAmountDto;
}

export class PartnerRankingItemDto extends PartnerRankingFiguresDto {
  @ApiProperty()
  partnerId!: string;

  @ApiProperty()
  partnerName!: string;

  @ApiProperty({ enum: PartnerStatus })
  partnerStatus!: PartnerStatus;

  @ApiProperty({
    type: PartnerRankingRatesDto,
    description: '지금 요율 (rates와 같은 모양)',
  })
  rates!: PartnerRankingRatesDto;

  @ApiProperty({
    nullable: true,
    type: Number,
    description: '전체 발생 수수료 중 비중',
  })
  feeShareBps!: number | null;

  @ApiProperty({
    nullable: true,
    type: Number,
    description: '음수 잔액 / 마이너스 한도. 한도 0이면 null',
  })
  creditUsageBps!: number | null;
}

export class PartnerDashboardRankingResponseDto {
  @ApiProperty({ type: DashboardRangeDto })
  range!: DashboardRangeDto;

  @ApiProperty({ type: DashboardPreviousRangeDto, nullable: true })
  previousRange!: DashboardPreviousRangeDto | null;

  @ApiProperty()
  asOf!: string;

  @ApiProperty({ enum: PartnerRankingSort })
  sort!: PartnerRankingSort;

  @ApiProperty({
    type: [PartnerRankingItemDto],
    description: '운영 중 업체는 실적이 없어도 포함, 그 밖은 실적이 있을 때만',
  })
  items!: PartnerRankingItemDto[];

  @ApiProperty({
    type: PartnerRankingFiguresDto,
    description: '합계 행 (실효 요율·완료율은 가중)',
  })
  total!: PartnerRankingFiguresDto;
}
