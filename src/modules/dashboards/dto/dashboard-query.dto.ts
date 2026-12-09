import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsOptional, IsUUID, Matches } from 'class-validator';

import { DashboardPeriod } from '../domain/enums/dashboard-period.enum';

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
