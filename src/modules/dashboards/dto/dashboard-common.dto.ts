import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

import { DashboardBucket } from '../domain/enums/dashboard-bucket.enum';
import { DashboardPeriod } from '../domain/enums/dashboard-period.enum';

export class DashboardRangeDto {
  @ApiProperty({ enum: DashboardPeriod })
  period!: DashboardPeriod;

  @ApiProperty({
    nullable: true,
    description: 'KST 첫 날. ALL이면 null',
    type: String,
  })
  from!: string | null;

  @ApiProperty({ description: 'KST 마지막 날 (포함)' })
  to!: string;

  @ApiProperty({ example: 'Asia/Seoul' })
  timezone!: string;

  @ApiProperty({ description: '기간이 아직 끝나지 않음 (오늘 포함)' })
  partial!: boolean;
}

export class DashboardPreviousRangeDto {
  @ApiProperty()
  from!: string;

  @ApiProperty()
  to!: string;
}

/** 금액 (bigint 문자열). previous는 ALL이면 null */
export class DashboardAmountValueDto {
  @ApiProperty({ example: '41150' })
  value!: string;

  @ApiProperty({ nullable: true, type: String })
  previous!: string | null;
}

export class DashboardCountValueDto {
  @ApiProperty()
  value!: number;

  @ApiProperty({ nullable: true, type: Number })
  previous!: number | null;
}

/** bps·초 같은 정수 비율. 분모가 0이면 value null */
export class DashboardRatioValueDto {
  @ApiProperty({ nullable: true, type: Number })
  value!: number | null;

  @ApiProperty({ nullable: true, type: Number })
  previous!: number | null;

  @ApiPropertyOptional({ description: '전체 값이 가중 평균이면 true' })
  weighted?: boolean;
}

export class DashboardCountAmountDto {
  @ApiProperty()
  count!: number;

  @ApiProperty()
  amount!: string;
}

/** 표본이 없으면 value null인 금액 (예: 건당 평균) */
export class DashboardNullableAmountValueDto {
  @ApiProperty({ nullable: true, type: String })
  value!: string | null;

  @ApiProperty({ nullable: true, type: String })
  previous!: string | null;
}

/** 추이 응답 공통 머리 (p0-admin-dashboard.md §2.3) */
export class DashboardSeriesMetaDto {
  @ApiProperty({ enum: DashboardBucket })
  bucket!: DashboardBucket;

  @ApiProperty({ description: '요청한 KST 시작 날짜' })
  from!: string;

  @ApiProperty({ description: '요청한 KST 끝 날짜 (포함)' })
  to!: string;

  @ApiProperty({ example: 'Asia/Seoul' })
  timezone!: string;

  @ApiProperty()
  asOf!: string;
}
