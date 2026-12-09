import { ApiProperty } from '@nestjs/swagger';

import { DashboardSeriesMetaDto } from './dashboard-common.dto';

/** 수수료·할인은 accrued_at, 원금·건수는 전환 completed_at 기준 */
export class PartnerSeriesItemDto {
  @ApiProperty({ description: '버킷 첫 날 (KST)' })
  key!: string;

  @ApiProperty()
  feeCharge!: string;

  @ApiProperty()
  feeRedeem!: string;

  @ApiProperty()
  promotionDiscount!: string;

  @ApiProperty()
  grossCharge!: string;

  @ApiProperty()
  grossRedeem!: string;

  @ApiProperty()
  countCharge!: number;

  @ApiProperty()
  countRedeem!: number;
}

export class PartnerDashboardSeriesResponseDto extends DashboardSeriesMetaDto {
  @ApiProperty({ nullable: true, type: String })
  partnerId!: string | null;

  @ApiProperty({
    type: [PartnerSeriesItemDto],
    description: '빈 버킷도 0으로 채운다',
  })
  items!: PartnerSeriesItemDto[];
}
