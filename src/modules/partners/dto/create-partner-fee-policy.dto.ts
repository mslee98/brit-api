import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  Length,
  Max,
  Min,
} from 'class-validator';

import { FeeRoundingRule } from '../domain/enums/fee-rounding-rule.enum';
import { PartnerFeeTarget } from '../domain/enums/partner-fee-target.enum';

/**
 * 수수료 정책 = CHARGE/REDEEM별 수수료 산정만.
 * 정산 주기·요일·입금 기한은 업체 정산 정책(`PUT …/settlement-policy`)에서 관리한다 (AD-7 B).
 */
export class CreatePartnerFeePolicyDto {
  @ApiProperty({ enum: PartnerFeeTarget })
  @IsEnum(PartnerFeeTarget)
  feeTarget!: PartnerFeeTarget;

  @ApiProperty({ example: 70, description: '수수료율 (bps). 70 = 0.7%' })
  @IsInt()
  @Min(0)
  @Max(10000)
  feeRateBps!: number;

  @ApiPropertyOptional({ example: 0, description: '고정 수수료 (MS 최소단위)' })
  @IsOptional()
  @IsInt()
  @Min(0)
  fixedFeeAmount?: number;

  @ApiPropertyOptional({ enum: FeeRoundingRule, default: FeeRoundingRule.FLOOR })
  @IsOptional()
  @IsEnum(FeeRoundingRule)
  roundingRule?: FeeRoundingRule;

  @ApiProperty({ example: '2026-11-05T00:00:00.000Z' })
  @IsISO8601()
  effectiveFrom!: string;

  @ApiPropertyOptional({ example: null })
  @IsOptional()
  @IsISO8601()
  effectiveTo?: string | null;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiProperty({
    example: '초기 수수료 0.7%',
    description:
      '등록 사유 (감사 로그, 5~500자). 정책은 사유와 함께 단독 등록한다 (D-17)',
  })
  @IsString()
  @Length(5, 500)
  reason!: string;
}
