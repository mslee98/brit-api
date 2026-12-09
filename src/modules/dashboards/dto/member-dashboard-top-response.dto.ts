import { ApiProperty } from '@nestjs/swagger';

import { MemberTopRank } from '../domain/enums/member-top-rank.enum';
import {
  DashboardPreviousRangeDto,
  DashboardRangeDto,
} from './dashboard-common.dto';

export class MemberTopItemDto {
  @ApiProperty()
  userId!: string;

  @ApiProperty({
    nullable: true,
    type: String,
    description: '프로필이 없으면 null',
  })
  name!: string | null;

  @ApiProperty()
  loginId!: string;

  @ApiProperty({
    description: 'BUY·SELL은 완료 거래 수, DISPUTE·CANCEL은 걸린 건수',
  })
  count!: number;

  @ApiProperty({ description: '그 거래들의 Coin 금액 합' })
  coinAmount!: string;

  @ApiProperty({
    description: '이 회원의 첫 완료 거래(구매·판매 무관)가 이 기간 안에 있음',
  })
  firstTradeInRange!: boolean;
}

/** M6 — 회원별 상위 N */
export class MemberDashboardTopResponseDto {
  @ApiProperty({ type: DashboardRangeDto })
  range!: DashboardRangeDto;

  @ApiProperty({ type: DashboardPreviousRangeDto, nullable: true })
  previousRange!: DashboardPreviousRangeDto | null;

  @ApiProperty()
  asOf!: string;

  @ApiProperty({ enum: MemberTopRank })
  rank!: MemberTopRank;

  @ApiProperty({
    type: [MemberTopItemDto],
    description: 'BUY·SELL은 금액→건수, DISPUTE·CANCEL은 건수→금액 내림차순',
  })
  items!: MemberTopItemDto[];

  @ApiProperty({ description: '기간 안에 첫 완료 거래가 있는 회원 수' })
  newTraders!: number;
}
