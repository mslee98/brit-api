import { ApiProperty } from '@nestjs/swagger';

import { PartnerSettlementCycle } from '../../partners/domain/enums/partner-settlement-cycle.enum';

export class PartnerReceivableItemDto {
  @ApiProperty()
  partnerId!: string;

  @ApiProperty()
  partnerName!: string;

  @ApiProperty({
    description:
      '미정산(ACCRUED) 수수료 합 — 정산서 전 + 정산서는 나왔지만 완료 전',
  })
  accrued!: string;

  @ApiProperty({ description: '미정산(ACCRUED) 건수' })
  count!: number;

  @ApiProperty({
    nullable: true,
    type: String,
    description: '가장 오래된 미정산 발생 시각',
  })
  oldestAccruedAt!: string | null;

  @ApiProperty({
    description: '정산서에 아직 안 들어간 수수료 (다음 정산서로 갈 금액)',
  })
  unbilledAmount!: string;

  @ApiProperty()
  unbilledCount!: number;

  @ApiProperty({
    description: '이번 정산금 — 가장 최근 유효 정산서의 남은 금액',
  })
  currentDue!: string;

  @ApiProperty({
    description: '기존 미납금 — 그보다 앞선 정산서들의 남은 금액',
  })
  priorDue!: string;

  @ApiProperty({ description: '전체 미납금 = 이번 정산금 + 기존 미납금' })
  totalDue!: string;

  @ApiProperty({ description: '입금 기한이 지난 남은 금액' })
  overdueAmount!: string;

  @ApiProperty({
    nullable: true,
    type: String,
    description: '남은 금액이 있는 정산서 중 가장 이른 입금 기한',
  })
  earliestDueAt!: string | null;

  @ApiProperty({ description: '누적 정산 완료(SETTLED) 합계' })
  settledTotal!: string;

  @ApiProperty({
    enum: PartnerSettlementCycle,
    nullable: true,
    description: '업체 정산 정책의 주기 (AD-7 B)',
  })
  settlementCycle!: PartnerSettlementCycle | null;

  @ApiProperty({ description: '정산 정책 확인 필요 (이관 때 정산 값이 갈림)' })
  requiresReview!: boolean;
}

export class PartnerReceivablesTotalDto {
  @ApiProperty()
  accrued!: string;

  @ApiProperty()
  count!: number;

  @ApiProperty()
  unbilledAmount!: string;

  @ApiProperty()
  currentDue!: string;

  @ApiProperty()
  priorDue!: string;

  @ApiProperty()
  totalDue!: string;

  @ApiProperty()
  overdueAmount!: string;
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
