import { ApiProperty } from '@nestjs/swagger';

import {
  DashboardAmountValueDto,
  DashboardCountValueDto,
  DashboardPreviousRangeDto,
  DashboardRangeDto,
  DashboardRatioValueDto,
} from './dashboard-common.dto';

export class DashboardCountOnlyDto {
  @ApiProperty({ type: DashboardCountValueDto })
  count!: DashboardCountValueDto;
}

export class DashboardCountCoinDto extends DashboardCountOnlyDto {
  @ApiProperty({ type: DashboardAmountValueDto })
  coinAmount!: DashboardAmountValueDto;
}

export class MemberCompletedTradesDto extends DashboardCountCoinDto {
  @ApiProperty({ type: DashboardAmountValueDto })
  paymentAmount!: DashboardAmountValueDto;
}

/** A 이용 규모 · C 실패 합계 (p0-admin-dashboard.md §3.1) */
export class MemberSummaryTradesDto {
  @ApiProperty({
    type: MemberCompletedTradesDto,
    description: 'completed_at 기준',
  })
  completed!: MemberCompletedTradesDto;

  @ApiProperty({
    type: DashboardCountOnlyDto,
    description: 'created_at 기준 (분쟁률 분모)',
  })
  created!: DashboardCountOnlyDto;

  @ApiProperty({
    type: DashboardCountOnlyDto,
    description: 'cancelled_at 기준',
  })
  cancelled!: DashboardCountOnlyDto;

  @ApiProperty({
    type: DashboardCountOnlyDto,
    description: '입금 기한 초과 이벤트가 난 거래 수',
  })
  paymentTimedOut!: DashboardCountOnlyDto;

  @ApiProperty({
    type: DashboardCountOnlyDto,
    description: '판매자 확인 기한 초과 이벤트가 난 거래 수',
  })
  sellerConfirmTimedOut!: DashboardCountOnlyDto;

  @ApiProperty({
    type: DashboardCountValueDto,
    description: '완료 거래의 구매자 ∪ 판매자',
  })
  traders!: DashboardCountValueDto;

  @ApiProperty({ type: DashboardCountValueDto })
  buyers!: DashboardCountValueDto;

  @ApiProperty({ type: DashboardCountValueDto })
  sellers!: DashboardCountValueDto;
}

export class MemberSummaryOrdersDto {
  @ApiProperty({ type: DashboardCountCoinDto })
  buyCreated!: DashboardCountCoinDto;

  @ApiProperty({
    type: DashboardCountCoinDto,
    description: '거래소 등록 (original_coin_amount)',
  })
  sellListed!: DashboardCountCoinDto;

  @ApiProperty({ type: DashboardCountOnlyDto, description: 'expired_at 기준' })
  buyExpired!: DashboardCountOnlyDto;

  @ApiProperty({
    type: DashboardCountOnlyDto,
    description: 'cancelled_at 기준',
  })
  buyCancelled!: DashboardCountOnlyDto;
}

/** D 분쟁 합계 */
export class MemberSummaryDisputesDto {
  @ApiProperty({
    type: DashboardCountValueDto,
    description: 'requested_at 기준',
  })
  opened!: DashboardCountValueDto;

  @ApiProperty({
    type: DashboardCountValueDto,
    description: 'RESOLVED · resolved_at 기준',
  })
  resolved!: DashboardCountValueDto;

  @ApiProperty({
    type: DashboardRatioValueDto,
    description: '분쟁 접수 / 생성 거래',
  })
  rateBps!: DashboardRatioValueDto;
}

/** G 회원 흐름 */
export class MemberSummaryMembersDto {
  @ApiProperty({ type: DashboardCountValueDto })
  submitted!: DashboardCountValueDto;

  @ApiProperty({ type: DashboardCountValueDto })
  approved!: DashboardCountValueDto;

  @ApiProperty({ type: DashboardCountValueDto })
  rejected!: DashboardCountValueDto;

  @ApiProperty({ type: DashboardCountValueDto })
  suspended!: DashboardCountValueDto;

  @ApiProperty({ type: DashboardCountValueDto, description: '계좌 변경 요청' })
  bankChangeRequested!: DashboardCountValueDto;
}

export class MemberDashboardSummaryResponseDto {
  @ApiProperty({ type: DashboardRangeDto })
  range!: DashboardRangeDto;

  @ApiProperty({ type: DashboardPreviousRangeDto, nullable: true })
  previousRange!: DashboardPreviousRangeDto | null;

  @ApiProperty()
  asOf!: string;

  @ApiProperty({ type: MemberSummaryTradesDto })
  trades!: MemberSummaryTradesDto;

  @ApiProperty({ type: MemberSummaryOrdersDto })
  orders!: MemberSummaryOrdersDto;

  @ApiProperty({ type: MemberSummaryDisputesDto })
  disputes!: MemberSummaryDisputesDto;

  @ApiProperty({ type: MemberSummaryMembersDto })
  members!: MemberSummaryMembersDto;
}
