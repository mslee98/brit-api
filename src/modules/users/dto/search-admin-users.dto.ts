import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';

import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto';
import { UserBankAccountStatus } from '../domain/enums/user-bank-account-status.enum';
import { UserStatus } from '../domain/enums/user-status.enum';
import { AdminWalletStatusView } from './admin-user-ops-snapshot.dto';

export class SearchAdminUsersDto extends PaginationQueryDto {
  @ApiPropertyOptional({ enum: UserStatus })
  @IsOptional()
  @IsEnum(UserStatus)
  status?: UserStatus;

  @ApiPropertyOptional({
    description: 'loginId / name / phone / nickname 부분 검색',
    maxLength: 100,
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  @Type(() => String)
  q?: string;

  /** list extras와 동일: ACTIVE 우선, 없으면 가입용 PENDING_APPROVAL */
  @ApiPropertyOptional({ enum: UserBankAccountStatus })
  @IsOptional()
  @IsEnum(UserBankAccountStatus)
  bankStatus?: UserBankAccountStatus;

  @ApiPropertyOptional({ enum: AdminWalletStatusView })
  @IsOptional()
  @IsEnum(AdminWalletStatusView)
  walletStatus?: AdminWalletStatusView;

  /**
   * 목록 기준 처리 필요:
   * PENDING/SUSPENDED 회원 · 계좌 변경 대기 · 지갑 LOCKED
   */
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => {
    if (value === true || value === 'true') return true;
    if (value === false || value === 'false') return false;
    return undefined;
  })
  @IsBoolean()
  needsAction?: boolean;
}
