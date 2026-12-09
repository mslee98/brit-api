import { ApiProperty } from '@nestjs/swagger';

export class MemberLiveCountDto {
  @ApiProperty()
  count!: number;
}

export class MemberLiveMatchingDto extends MemberLiveCountDto {
  @ApiProperty({
    description: '아직 매칭되지 않은 금액 Σ(coin_amount − matched_coin_amount)',
  })
  coinAmount!: string;
}

export class MemberLiveMarketDto extends MemberLiveCountDto {
  @ApiProperty({ description: 'Σ remaining_coin_amount' })
  remainingCoinAmount!: string;
}

export class MemberLiveTradesInProgressDto {
  @ApiProperty()
  WAITING_BUYER_PAYMENT!: number;

  @ApiProperty()
  WAITING_SELLER_CONFIRMATION!: number;

  @ApiProperty()
  COIN_TRANSFERRING!: number;
}

export class MemberLiveTransferStuckDto extends MemberLiveCountDto {
  @ApiProperty({
    type: [String],
    description: '이체 시작이 오래된 순 최대 20개 (목록 링크용)',
  })
  tradeIds!: string[];
}

export class MemberLiveStuckDto {
  @ApiProperty({ description: '입금 기한 초과 상태 거래' })
  paymentTimeout!: number;

  @ApiProperty({ description: '분쟁 중 거래' })
  disputed!: number;

  @ApiProperty({ description: '담당자 미배정 분쟁' })
  disputesUnassigned!: number;

  @ApiProperty({
    type: MemberLiveTransferStuckDto,
    description: 'Coin 이체 시작 후 30분 넘게 끝나지 않은 거래 (AD-R8)',
  })
  transferOver30m!: MemberLiveTransferStuckDto;
}

/** M2 지금 상태 — 기간 없음 (p0-admin-dashboard.md §3.2) */
export class MemberDashboardLiveResponseDto {
  @ApiProperty()
  asOf!: string;

  @ApiProperty({
    type: MemberLiveMatchingDto,
    description: '구매 주문 MATCHING · REQUEST_PENDING',
  })
  matching!: MemberLiveMatchingDto;

  @ApiProperty({
    type: MemberLiveCountDto,
    description: '거래 요청 PENDING_SELLER',
  })
  sellerResponsePending!: MemberLiveCountDto;

  @ApiProperty({
    type: MemberLiveMarketDto,
    description: '판매 주문 OPEN · PARTIALLY_MATCHED',
  })
  market!: MemberLiveMarketDto;

  @ApiProperty({ type: MemberLiveTradesInProgressDto })
  tradesInProgress!: MemberLiveTradesInProgressDto;

  @ApiProperty({ type: MemberLiveStuckDto })
  stuck!: MemberLiveStuckDto;
}
