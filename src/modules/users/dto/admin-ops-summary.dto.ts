import { ApiProperty } from '@nestjs/swagger';

export class AdminOpsSummaryDto {
  @ApiProperty()
  updatedAt!: string;

  @ApiProperty({ description: '완료·취소가 아닌 거래 수' })
  ongoingTrades!: number;

  @ApiProperty({ description: '해결·취소가 아닌 분쟁 수' })
  openDisputes!: number;

  @ApiProperty({ description: '담당자가 없는 분쟁 수' })
  unassignedDisputes!: number;

  @ApiProperty({ description: '가입 승인 대기 사용자 수' })
  pendingRegistrations!: number;

  @ApiProperty({ description: '입금 확인 전 충전 요청 수' })
  pendingCoinPurchases!: number;

  @ApiProperty({
    description: 'ACTIVE 사용자 계좌 변경 승인 대기 수 (replaces 있는 PENDING)',
  })
  pendingBankAccountChanges!: number;

  @ApiProperty({
    description: 'RECONCILIATION_REQUIRED 상태 업체 전환 수',
  })
  reconQueueCount!: number;

  @ApiProperty({
    description: 'PAYMENT_TIMEOUT 상태 거래 수',
  })
  timedOutTrades!: number;

  @ApiProperty({ description: '종료되지 않은 고객센터 상담 수' })
  openInquiries!: number;
}
