import { ApiProperty } from '@nestjs/swagger';

import { DashboardSeriesMetaDto } from './dashboard-common.dto';

/** 완료는 completed_at, 생성은 created_at, 취소는 cancelled_at, 분쟁은 requested_at 기준 */
export class MemberSeriesItemDto {
  @ApiProperty({ description: '버킷 첫 날 (KST)' })
  key!: string;

  @ApiProperty()
  completedCount!: number;

  @ApiProperty()
  completedCoinAmount!: string;

  @ApiProperty()
  paymentAmount!: string;

  @ApiProperty()
  createdCount!: number;

  @ApiProperty()
  cancelledCount!: number;

  @ApiProperty()
  disputesOpened!: number;
}

/** M3 — 회원 거래 추이 (p0-admin-dashboard.md §3.3) */
export class MemberDashboardSeriesResponseDto extends DashboardSeriesMetaDto {
  @ApiProperty({
    type: [MemberSeriesItemDto],
    description: '빈 버킷도 0으로 채운다',
  })
  items!: MemberSeriesItemDto[];
}
