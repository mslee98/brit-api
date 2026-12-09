import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

import {
  DashboardCountValueDto,
  DashboardPreviousRangeDto,
  DashboardRangeDto,
  DashboardRatioValueDto,
} from './dashboard-common.dto';

/** 사유·결말·경로 한 칸. `key`는 enum·코드 원문 (라벨은 프론트), 값이 없으면 `UNKNOWN` */
export class DashboardBreakdownItemDto {
  @ApiProperty({ example: 'PAYMENT_NOT_RECEIVED' })
  key!: string;

  @ApiProperty()
  count!: number;

  @ApiPropertyOptional({ description: '거래 금액 합 (거래가 있는 분류만)' })
  coinAmount?: string;
}

export class MemberDisputeHandlingDto {
  @ApiProperty({
    type: DashboardRatioValueDto,
    description: '접수 → 해결 중앙값(초), 기간 내 해결 건',
  })
  resolveMedianSeconds!: DashboardRatioValueDto;

  @ApiProperty({
    type: DashboardRatioValueDto,
    description: '접수 → 배정 중앙값(초), 기간 내 접수 건 중 배정된 것',
  })
  unassignedMedianSeconds!: DashboardRatioValueDto;
}

/** M5 — 기간 내 사유·결말·경로별. 목록은 건수 내림차순, 같으면 key 순 */
export class MemberDashboardBreakdownsResponseDto {
  @ApiProperty({ type: DashboardRangeDto })
  range!: DashboardRangeDto;

  @ApiProperty({ type: DashboardPreviousRangeDto, nullable: true })
  previousRange!: DashboardPreviousRangeDto | null;

  @ApiProperty()
  asOf!: string;

  @ApiProperty({
    type: [DashboardBreakdownItemDto],
    description: '거래 취소 사유 (cancelled_at)',
  })
  tradeCancellationReasons!: DashboardBreakdownItemDto[];

  @ApiProperty({
    type: [DashboardBreakdownItemDto],
    description: '분쟁 사유 (requested_at)',
  })
  disputeReasons!: DashboardBreakdownItemDto[];

  @ApiProperty({
    type: [DashboardBreakdownItemDto],
    description: '분쟁 결말 (resolved_at)',
  })
  disputeResolutions!: DashboardBreakdownItemDto[];

  @ApiProperty({
    type: [DashboardBreakdownItemDto],
    description: '매칭 실패 사유 (NO_MATCH, attempted_at)',
  })
  matchFailureReasons!: DashboardBreakdownItemDto[];

  @ApiProperty({
    type: [DashboardBreakdownItemDto],
    description: '판매자 거절 사유 (rejected_at)',
  })
  sellerRejectionReasons!: DashboardBreakdownItemDto[];

  @ApiProperty({
    type: [DashboardBreakdownItemDto],
    description:
      '거래 요청 결말 — 기간 내 생성 요청의 지금 상태 (PENDING_SELLER 포함)',
  })
  tradeRequestOutcomes!: DashboardBreakdownItemDto[];

  @ApiProperty({
    type: [DashboardBreakdownItemDto],
    description: '완료 거래 경로 MATCHING · MARKET · LEGACY(요청 없음)',
  })
  tradeOrigins!: DashboardBreakdownItemDto[];

  @ApiProperty({ type: MemberDisputeHandlingDto })
  disputeHandling!: MemberDisputeHandlingDto;

  @ApiProperty({
    type: DashboardCountValueDto,
    description: '기간 내 분쟁 2건 이상에 걸린 회원 수 (구매자·판매자 모두)',
  })
  repeatDisputeMembers!: DashboardCountValueDto;
}
