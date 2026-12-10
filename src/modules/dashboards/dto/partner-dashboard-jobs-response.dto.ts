import { ApiProperty } from '@nestjs/swagger';

import { PartnerJobAbnormalKind } from '../domain/enums/partner-job-abnormal-kind.enum';

export class PartnerJobAbnormalCountsDto {
  @ApiProperty({ description: '멈춘 작업 (자동 재시도 없음)' })
  failed!: number;

  @ApiProperty({ description: '업체 결과 확인 대기' })
  manualReview!: number;

  @ApiProperty({ description: '같은 예외로 계속 다시 시도 중' })
  retrying!: number;

  @ApiProperty({ description: '긴급 중단으로 보류 (의도된 정지)' })
  paused!: number;
}

export class PartnerJobAbnormalRefDto {
  @ApiProperty()
  exchangeId!: string;

  @ApiProperty()
  jobId!: string;

  @ApiProperty({ enum: PartnerJobAbnormalKind })
  kind!: PartnerJobAbnormalKind;

  @ApiProperty({ nullable: true, type: String })
  lastErrorCode!: string | null;

  @ApiProperty()
  attemptCount!: number;

  @ApiProperty({ description: '작업이 마지막으로 바뀐 시각' })
  since!: string;
}

export class PartnerJobAbnormalItemDto extends PartnerJobAbnormalCountsDto {
  @ApiProperty()
  partnerId!: string;

  @ApiProperty()
  partnerName!: string;

  @ApiProperty({ description: '가장 오래 머문 이상 작업의 마지막 변경 시각' })
  oldestSince!: string;

  @ApiProperty({
    type: [PartnerJobAbnormalRefDto],
    description: '오래된 순 최대 20건',
  })
  refs!: PartnerJobAbnormalRefDto[];
}

/** 업체 지급 작업 이상 (지금 기준). 처리 필요(멈춤·확인 대기·반복 예외) 많은 순 */
export class PartnerDashboardJobsResponseDto {
  @ApiProperty()
  asOf!: string;

  @ApiProperty({ type: PartnerJobAbnormalCountsDto })
  total!: PartnerJobAbnormalCountsDto;

  @ApiProperty({ type: [PartnerJobAbnormalItemDto] })
  items!: PartnerJobAbnormalItemDto[];
}
