import { ApiProperty } from '@nestjs/swagger';

import { PartnerStatus } from '../../partners/domain/enums/partner-status.enum';

export class PartnerRateDto {
  @ApiProperty()
  policyId!: string;

  @ApiProperty({ description: '지금 적용 요율 (bps)' })
  rateBps!: number;

  @ApiProperty()
  fixedFee!: string;

  @ApiProperty({ description: '기간 한정 정책(종료일 있음)' })
  limited!: boolean;

  @ApiProperty({ nullable: true, type: String })
  effectiveTo!: string | null;

  @ApiProperty({
    nullable: true,
    type: Number,
    description: '지금 계약 요율 (종료일 없는 정책)',
  })
  contractRateBps!: number | null;

  @ApiProperty({
    nullable: true,
    type: Number,
    description: '기간 한정이면 끝난 뒤 적용 요율. 없으면 null',
  })
  afterRateBps!: number | null;
}

export class PartnerRatesItemDto {
  @ApiProperty()
  partnerId!: string;

  @ApiProperty()
  partnerName!: string;

  @ApiProperty({ enum: PartnerStatus })
  partnerStatus!: PartnerStatus;

  @ApiProperty({
    type: PartnerRateDto,
    nullable: true,
    description: '적용 정책이 없으면 null',
  })
  CHARGE!: PartnerRateDto | null;

  @ApiProperty({ type: PartnerRateDto, nullable: true })
  REDEEM!: PartnerRateDto | null;
}

export class PartnerDashboardRatesResponseDto {
  @ApiProperty()
  asOf!: string;

  @ApiProperty({ type: [PartnerRatesItemDto] })
  items!: PartnerRatesItemDto[];
}
