import { ApiProperty } from '@nestjs/swagger';

import { DashboardCheckLevel } from '../domain/enums/dashboard-check-level.enum';
import { PartnerIntegrityCheckId } from '../domain/enums/partner-integrity-check-id.enum';

export class PartnerIntegrityItemDto {
  @ApiProperty()
  partnerId!: string;

  @ApiProperty()
  partnerName!: string;

  @ApiProperty({ nullable: true, enum: ['CHARGE', 'REDEEM'], type: String })
  target!: 'CHARGE' | 'REDEEM' | null;

  @ApiProperty({
    type: [String],
    description: '관련 정책·전환·발생 id (목록 링크용, 최대 20개)',
  })
  refIds!: string[];
}

export class PartnerIntegrityCheckDto {
  @ApiProperty({ enum: PartnerIntegrityCheckId })
  id!: PartnerIntegrityCheckId;

  @ApiProperty({ enum: DashboardCheckLevel })
  level!: DashboardCheckLevel;

  @ApiProperty({
    description: '건수 (FEE_MISSING·CALC_MISMATCH는 행 수, 그 밖은 항목 수)',
  })
  count!: number;

  @ApiProperty({ type: [PartnerIntegrityItemDto] })
  items!: PartnerIntegrityItemDto[];
}

/** 수익 누락·정책 감시 (지금 기준). 이상이 없으면 checks: [] */
export class PartnerDashboardIntegrityResponseDto {
  @ApiProperty()
  asOf!: string;

  @ApiProperty({ type: [PartnerIntegrityCheckDto] })
  checks!: PartnerIntegrityCheckDto[];
}
