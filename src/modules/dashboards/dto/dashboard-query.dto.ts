import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsEnum,
  IsInt,
  IsOptional,
  IsUUID,
  Matches,
  Max,
  Min,
} from 'class-validator';

import { DashboardBucket } from '../domain/enums/dashboard-bucket.enum';
import { DashboardPeriod } from '../domain/enums/dashboard-period.enum';
import { MemberTopRank } from '../domain/enums/member-top-rank.enum';
import { PartnerRankingSort } from '../domain/enums/partner-ranking-sort.enum';

export class DashboardPeriodQueryDto {
  @ApiProperty({ enum: DashboardPeriod })
  @IsEnum(DashboardPeriod)
  period!: DashboardPeriod;

  @ApiPropertyOptional({
    description:
      'KST 날짜 YYYY-MM-DD. ALL이 아니면 필수 — 그 날을 포함하는 하루·주(월요일 시작)·달',
    example: '2026-12-09',
  })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  date?: string;
}

export class PartnerDashboardSummaryQueryDto extends DashboardPeriodQueryDto {
  @ApiPropertyOptional({ description: '주면 그 업체만, 없으면 전체' })
  @IsOptional()
  @IsUUID()
  partnerId?: string;
}

export class PartnerDashboardRankingQueryDto extends DashboardPeriodQueryDto {
  @ApiPropertyOptional({
    enum: PartnerRankingSort,
    default: PartnerRankingSort.FEE,
  })
  @IsOptional()
  @IsEnum(PartnerRankingSort)
  sort?: PartnerRankingSort;
}

export class DashboardSeriesQueryDto {
  @ApiProperty({ enum: DashboardBucket })
  @IsEnum(DashboardBucket)
  bucket!: DashboardBucket;

  @ApiProperty({
    description: 'KST 시작 날짜 YYYY-MM-DD (포함)',
    example: '2026-12-01',
  })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  from!: string;

  @ApiProperty({
    description: 'KST 끝 날짜 YYYY-MM-DD (포함)',
    example: '2026-12-09',
  })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  to!: string;
}

export class PartnerDashboardSeriesQueryDto extends DashboardSeriesQueryDto {
  @ApiPropertyOptional({ description: '주면 그 업체만' })
  @IsOptional()
  @IsUUID()
  partnerId?: string;
}

export const MEMBER_TOP_DEFAULT_LIMIT = 10;
export const MEMBER_TOP_MAX_LIMIT = 50;

export class MemberDashboardTopQueryDto extends DashboardPeriodQueryDto {
  @ApiProperty({ enum: MemberTopRank })
  @IsEnum(MemberTopRank)
  rank!: MemberTopRank;

  @ApiPropertyOptional({
    minimum: 1,
    maximum: MEMBER_TOP_MAX_LIMIT,
    default: MEMBER_TOP_DEFAULT_LIMIT,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MEMBER_TOP_MAX_LIMIT)
  limit?: number;
}
