import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsEnum,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto';
import { PartnerSettlementCycle } from '../domain/enums/partner-settlement-cycle.enum';
import { PartnerSettlementDepositMethod } from '../domain/enums/partner-settlement-deposit-method.enum';
import { PartnerSettlementDepositStatus } from '../domain/enums/partner-settlement-deposit-status.enum';
import { PartnerSettlementStatementStatus } from '../domain/enums/partner-settlement-statement-status.enum';
import { PartnerSettlementVoidReason } from '../domain/enums/partner-settlement-void-reason.enum';
import { UsdtNetwork } from '../domain/enums/usdt-network.enum';

/** 원 단위 양의 정수 문자열 (bigint) */
export const KRW_AMOUNT_PATTERN = /^[1-9]\d{0,17}$/;
/** USDT 수량 — 소수 6자리까지 */
export const USDT_AMOUNT_PATTERN = /^(0|[1-9]\d{0,31})(\.\d{1,6})?$/;
/** 환율 (1 USDT당 원) — 소수 4자리까지 */
export const EXCHANGE_RATE_PATTERN = /^(0|[1-9]\d{0,13})(\.\d{1,4})?$/;

export const SETTLEMENT_MAX_ALLOCATIONS = 50;

const REASON_EXAMPLE = '계약 변경으로 주 정산 전환';

// ── 정산 정책 ─────────────────────────────────────────────

export class ChangePartnerSettlementPolicyDto {
  @ApiProperty({ enum: PartnerSettlementCycle })
  @IsEnum(PartnerSettlementCycle)
  cycle!: PartnerSettlementCycle;

  @ApiPropertyOptional({ example: 1, description: 'WEEKLY 필수. 1=월 … 7=일' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(7)
  weekday?: number | null;

  @ApiPropertyOptional({ example: 1, description: 'MONTHLY 필수. 1–28' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(28)
  monthDay?: number | null;

  @ApiPropertyOptional({ example: 3, description: 'EVERY_N_DAYS 필수. 2–90' })
  @IsOptional()
  @IsInt()
  @Min(2)
  @Max(90)
  intervalDays?: number | null;

  @ApiPropertyOptional({
    example: '2026-12-01',
    description: 'EVERY_N_DAYS 필수. 첫 구간 시작 KST 날짜',
  })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  anchorDate?: string | null;

  @ApiProperty({ example: 0, description: '마감 기준 시각 (KST 0–23시)' })
  @IsInt()
  @Min(0)
  @Max(23)
  cutoffHour!: number;

  @ApiProperty({
    example: 3,
    description: '기간 끝에서 입금 기한까지 일수 (0–60)',
  })
  @IsInt()
  @Min(0)
  @Max(60)
  paymentDueDays!: number;

  @ApiProperty({ example: REASON_EXAMPLE, description: '변경 사유 (5~500자)' })
  @IsString()
  @Length(5, 500)
  reason!: string;
}

// ── 정산서 ────────────────────────────────────────────────

export class SearchPartnerSettlementStatementsDto extends PaginationQueryDto {
  @ApiPropertyOptional({ enum: PartnerSettlementStatementStatus })
  @IsOptional()
  @IsEnum(PartnerSettlementStatementStatus)
  status?: PartnerSettlementStatementStatus;
}

export class CreatePartnerSettlementStatementDto {
  @ApiProperty({
    example: '2026-12-11T00:00:00+09:00',
    description:
      '정산 기간 끝 (제외). 지금 이전이어야 한다. 시작은 마지막 정산서 끝(없으면 가장 오래된 미귀속 수수료)',
  })
  @IsISO8601()
  periodEnd!: string;
}

export class VoidPartnerSettlementStatementDto {
  @ApiProperty({ enum: PartnerSettlementVoidReason })
  @IsEnum(PartnerSettlementVoidReason)
  reasonCode!: PartnerSettlementVoidReason;

  @ApiProperty({
    example: '같은 기간 정산서가 두 번 만들어짐',
    description: '5~500자',
  })
  @IsString()
  @Length(5, 500)
  reason!: string;
}

// ── 입금 ──────────────────────────────────────────────────

export class SearchPartnerSettlementDepositsDto extends PaginationQueryDto {
  @ApiPropertyOptional({ enum: PartnerSettlementDepositStatus })
  @IsOptional()
  @IsEnum(PartnerSettlementDepositStatus)
  status?: PartnerSettlementDepositStatus;

  @ApiPropertyOptional({ enum: PartnerSettlementDepositMethod })
  @IsOptional()
  @IsEnum(PartnerSettlementDepositMethod)
  method?: PartnerSettlementDepositMethod;
}

export class PartnerSettlementAllocationInputDto {
  @ApiProperty()
  @IsUUID()
  statementId!: string;

  @ApiProperty({ example: '120000', description: '배분할 원화 금액' })
  @Matches(KRW_AMOUNT_PATTERN)
  krwAmount!: string;
}

export class AllocatePartnerSettlementDepositDto {
  @ApiProperty({ type: [PartnerSettlementAllocationInputDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(SETTLEMENT_MAX_ALLOCATIONS)
  @ValidateNested({ each: true })
  @Type(() => PartnerSettlementAllocationInputDto)
  allocations!: PartnerSettlementAllocationInputDto[];
}

/**
 * 입금 등록 — 관리자가 은행·체인 탐색기에서 직접 확인한 뒤 등록한다.
 * USDT: network·txHash·eventIndex·assetAmount·fromAddress·toAddress·exchangeRate 필수, 원화 인정액은 서버가 FLOOR(수량×환율)로 계산.
 * BANK_TRANSFER: depositorName·krwAmount 필수, bankTransactionId 선택.
 */
export class RecordPartnerSettlementDepositDto {
  @ApiProperty({ enum: PartnerSettlementDepositMethod })
  @IsEnum(PartnerSettlementDepositMethod)
  method!: PartnerSettlementDepositMethod;

  @ApiProperty({
    example: '2026-12-11T10:30:00+09:00',
    description: '실제 입금 시각',
  })
  @IsISO8601()
  depositedAt!: string;

  @ApiPropertyOptional({
    example: '120000',
    description: 'BANK_TRANSFER 필수 — 실제 입금액(원)',
  })
  @IsOptional()
  @Matches(KRW_AMOUNT_PATTERN)
  krwAmount?: string;

  @ApiPropertyOptional({ enum: UsdtNetwork })
  @IsOptional()
  @IsEnum(UsdtNetwork)
  network?: UsdtNetwork;

  @ApiPropertyOptional({ description: 'USDT 트랜잭션 해시' })
  @IsOptional()
  @Matches(/^(0x)?[0-9a-fA-F]{32,100}$/)
  txHash?: string;

  @ApiPropertyOptional({
    example: 0,
    description:
      '한 트랜잭션 안 Transfer 이벤트 위치 (log index). 이벤트가 하나면 0',
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  eventIndex?: number;

  @ApiPropertyOptional({
    example: '85.120000',
    description: '실제 받은 USDT 수량',
  })
  @IsOptional()
  @Matches(USDT_AMOUNT_PATTERN)
  assetAmount?: string;

  @ApiPropertyOptional({ description: '송신 지갑 주소' })
  @IsOptional()
  @IsString()
  @Length(10, 120)
  fromAddress?: string;

  @ApiPropertyOptional({ description: '수신 지갑 주소 (BRIT 지갑)' })
  @IsOptional()
  @IsString()
  @Length(10, 120)
  toAddress?: string;

  @ApiPropertyOptional({
    example: '1410.5000',
    description: '적용 환율 (1 USDT당 원)',
  })
  @IsOptional()
  @Matches(EXCHANGE_RATE_PATTERN)
  exchangeRate?: string;

  @ApiPropertyOptional({ description: 'BANK_TRANSFER 필수 — 입금자명' })
  @IsOptional()
  @IsString()
  @Length(1, 100)
  depositorName?: string;

  @ApiPropertyOptional({ description: '은행 거래 식별번호 (확인 가능할 때)' })
  @IsOptional()
  @IsString()
  @Length(1, 100)
  bankTransactionId?: string;

  @ApiPropertyOptional({ description: '관리자 비고' })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  memo?: string;

  @ApiPropertyOptional({
    type: [PartnerSettlementAllocationInputDto],
    description: '같이 배분할 정산서 (일괄 입금). 비우면 미배분으로 남는다',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(SETTLEMENT_MAX_ALLOCATIONS)
  @ValidateNested({ each: true })
  @Type(() => PartnerSettlementAllocationInputDto)
  allocations?: PartnerSettlementAllocationInputDto[];
}

export class CancelPartnerSettlementDto {
  @ApiProperty({
    example: '입금액을 잘못 입력함',
    description: '취소 사유 (5~500자)',
  })
  @IsString()
  @Length(5, 500)
  reason!: string;
}

/** 실제 자금 반환 기록 — 시스템상 입금 확인 취소와 별개 */
export class RecordPartnerSettlementRefundDto {
  @ApiProperty({
    example: '30000',
    description: '돌려준 원화 금액 (미배분 금액 이하)',
  })
  @Matches(KRW_AMOUNT_PATTERN)
  krwAmount!: string;

  @ApiProperty({ example: '2026-12-12T09:00:00+09:00' })
  @IsISO8601()
  refundedAt!: string;

  @ApiPropertyOptional({
    description: '반환 송금 식별값 (TXID·은행 거래번호 등)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  reference?: string;

  @ApiProperty({ example: '초과 입금분 반환', description: '5~500자' })
  @IsString()
  @Length(5, 500)
  reason!: string;
}
