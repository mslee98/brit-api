import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsEnum, IsOptional } from 'class-validator';

import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto';
import { UserBankAccountStatus } from '../domain/enums/user-bank-account-status.enum';

export class SearchAdminBankAccountReviewsDto extends PaginationQueryDto {
  @ApiPropertyOptional({
    enum: UserBankAccountStatus,
    default: UserBankAccountStatus.PENDING_APPROVAL,
    description: '기본 PENDING_APPROVAL. 계좌 변경 대기만 조회',
  })
  @IsOptional()
  @IsEnum(UserBankAccountStatus)
  @Type(() => String)
  status?: UserBankAccountStatus = UserBankAccountStatus.PENDING_APPROVAL;
}

/** 스냅샷·목록에서 쓰는 계좌 요약 */
export class AdminBankAccountSummaryDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  bankCode!: string;

  @ApiPropertyOptional({ nullable: true })
  bankName!: string | null;

  /** 전체 계좌번호 — 관리자 API 전용 (운영 확인용, 2026-12-08 결정) */
  @ApiProperty()
  accountNumber!: string;

  @ApiProperty()
  accountNumberMasked!: string;

  @ApiProperty({ enum: UserBankAccountStatus })
  status!: UserBankAccountStatus;

  @ApiPropertyOptional({ nullable: true })
  holderName!: string | null;

  @ApiPropertyOptional({ nullable: true })
  requestedAt!: Date | null;

  @ApiPropertyOptional({ nullable: true })
  replacesBankAccountId!: string | null;
}

export class AdminBankAccountReviewListItemDto {
  @ApiProperty()
  userId!: string;

  @ApiProperty()
  loginId!: string;

  @ApiProperty()
  name!: string;

  @ApiPropertyOptional({ nullable: true })
  nickname!: string | null;

  @ApiProperty()
  bankAccountId!: string;

  @ApiProperty()
  bankCode!: string;

  @ApiPropertyOptional({ nullable: true })
  bankName!: string | null;

  /** 전체 계좌번호 — 관리자 API 전용 (운영 확인용, 2026-12-08 결정) */
  @ApiProperty()
  accountNumber!: string;

  @ApiProperty()
  accountNumberMasked!: string;

  @ApiProperty()
  holderName!: string;

  @ApiPropertyOptional({ nullable: true })
  replacesBankAccountId!: string | null;

  @ApiPropertyOptional({
    type: AdminBankAccountSummaryDto,
    nullable: true,
    description: '교체 대상 ACTIVE 계좌 요약',
  })
  activeBankAccount!: AdminBankAccountSummaryDto | null;

  @ApiProperty()
  requestedAt!: Date;
}
