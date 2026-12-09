import { ApiProperty } from '@nestjs/swagger';

import { FeeSettlementCycle } from '../../partners/domain/enums/fee-settlement-cycle.enum';

export class PartnerReceivableItemDto {
  @ApiProperty()
  partnerId!: string;

  @ApiProperty()
  partnerName!: string;

  @ApiProperty({ description: '미정산(ACCRUED) 합계' })
  accrued!: string;

  @ApiProperty()
  count!: number;

  @ApiProperty({
    nullable: true,
    type: String,
    description: '가장 오래된 미정산 발생 시각',
  })
  oldestAccruedAt!: string | null;

  @ApiProperty({ description: '누적 정산 완료(SETTLED) 합계' })
  settledTotal!: string;

  @ApiProperty({
    enum: FeeSettlementCycle,
    nullable: true,
    description: '지금 적용 정책(충전, 없으면 환전)의 정산 주기',
  })
  settlementCycle!: FeeSettlementCycle | null;
}

export class PartnerReceivablesTotalDto {
  @ApiProperty()
  accrued!: string;

  @ApiProperty()
  count!: number;
}

/** 받을 돈 (지금 기준). 미정산 금액 큰 순 */
export class PartnerDashboardReceivablesResponseDto {
  @ApiProperty()
  asOf!: string;

  @ApiProperty({ type: PartnerReceivablesTotalDto })
  total!: PartnerReceivablesTotalDto;

  @ApiProperty({ type: [PartnerReceivableItemDto] })
  items!: PartnerReceivableItemDto[];
}
