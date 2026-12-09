import { ApiProperty } from '@nestjs/swagger';

import { DashboardSignalLevel } from '../domain/enums/dashboard-signal-level.enum';
import { DashboardSignalUnit } from '../domain/enums/dashboard-signal-unit.enum';
import { MemberHealthSignalId } from '../domain/enums/member-health-signal-id.enum';
import {
  DashboardCountValueDto,
  DashboardPreviousRangeDto,
  DashboardRangeDto,
  DashboardRatioValueDto,
} from './dashboard-common.dto';

/** 값이 `min` 미만이거나 `max` 초과면 걸린다. `maxRatioToPreviousBps`는 직전 대비 배율 상한 */
export class SignalBoundDto {
  @ApiProperty({ nullable: true, type: Number })
  min!: number | null;

  @ApiProperty({ nullable: true, type: Number })
  max!: number | null;

  @ApiProperty({ nullable: true, type: Number, example: 15000 })
  maxRatioToPreviousBps!: number | null;
}

export class SignalThresholdDto {
  @ApiProperty({ type: SignalBoundDto, nullable: true })
  warning!: SignalBoundDto | null;

  @ApiProperty({ type: SignalBoundDto, nullable: true })
  critical!: SignalBoundDto | null;
}

export class MemberHealthSignalDto {
  @ApiProperty({ enum: MemberHealthSignalId })
  id!: MemberHealthSignalId;

  @ApiProperty({ enum: DashboardSignalUnit })
  unit!: DashboardSignalUnit;

  @ApiProperty({
    nullable: true,
    type: Number,
    description: '분모 0·표본 없음이면 null',
  })
  value!: number | null;

  @ApiProperty({
    nullable: true,
    type: Number,
    description: 'ALL이거나 지금 값이면 null',
  })
  previous!: number | null;

  @ApiProperty({ enum: DashboardSignalLevel })
  level!: DashboardSignalLevel;

  @ApiProperty({ type: SignalThresholdDto })
  threshold!: SignalThresholdDto;

  @ApiProperty({
    nullable: true,
    type: String,
    description: '툴팁용 분자 (건수·금액 문자열)',
  })
  numerator!: string | null;

  @ApiProperty({ nullable: true, type: String, description: '툴팁용 분모' })
  denominator!: string | null;
}

/** 기간 내 생성된 구매 주문 코호트의 단계별 건수 (전환율은 프론트) */
export class MemberHealthFunnelDto {
  @ApiProperty()
  buyOrders!: number;

  @ApiProperty({ description: '거래 요청이나 거래가 생긴 주문' })
  matched!: number;

  @ApiProperty()
  tradeCreated!: number;

  @ApiProperty({ description: '구매자 입금 알림' })
  paymentReported!: number;

  @ApiProperty()
  completed!: number;
}

/** 기간 내 완료 거래의 단계별 소요 시간 중앙값(초) */
export class MemberHealthStageMediansDto {
  @ApiProperty({
    type: DashboardRatioValueDto,
    description: '거래 생성 → 입금 알림',
  })
  createdToReported!: DashboardRatioValueDto;

  @ApiProperty({
    type: DashboardRatioValueDto,
    description: '입금 알림 → 판매자 확인',
  })
  reportedToConfirmed!: DashboardRatioValueDto;

  @ApiProperty({
    type: DashboardRatioValueDto,
    description: '판매자 확인 → 완료',
  })
  confirmedToCompleted!: DashboardRatioValueDto;
}

export class MemberDashboardHealthResponseDto {
  @ApiProperty({ type: DashboardRangeDto })
  range!: DashboardRangeDto;

  @ApiProperty({ type: DashboardPreviousRangeDto, nullable: true })
  previousRange!: DashboardPreviousRangeDto | null;

  @ApiProperty()
  asOf!: string;

  @ApiProperty({ type: [MemberHealthSignalDto] })
  signals!: MemberHealthSignalDto[];

  @ApiProperty({ type: MemberHealthFunnelDto })
  funnel!: MemberHealthFunnelDto;

  @ApiProperty({ type: MemberHealthStageMediansDto })
  stageMedians!: MemberHealthStageMediansDto;

  @ApiProperty({
    type: DashboardCountValueDto,
    description: '참고: 기간 내 매칭 시도(추천 제외)',
  })
  matchAttempts!: DashboardCountValueDto;
}
