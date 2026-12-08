import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

import { MobileCarrier } from '../domain/enums/mobile-carrier.enum';
import { GenderCode } from '../domain/enums/gender-code.enum';
import { UserBankAccountStatus } from '../domain/enums/user-bank-account-status.enum';
import { UserStatus } from '../domain/enums/user-status.enum';

export class UserApprovalBankAccountDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  bankCode!: string;

  /** 전체 계좌번호 — 관리자 API 전용 (운영 확인용, 2026-12-08 결정) */
  @ApiProperty()
  accountNumber!: string;

  @ApiProperty()
  accountNumberMasked!: string;

  @ApiProperty()
  holderName!: string;

  @ApiProperty({ enum: UserBankAccountStatus })
  status!: UserBankAccountStatus;
}

export class UserApprovalListItemDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  loginId!: string;

  @ApiProperty()
  phoneE164!: string;

  @ApiProperty({ enum: UserStatus })
  status!: UserStatus;

  @ApiProperty()
  registrationSubmittedAt!: Date;

  @ApiProperty()
  name!: string;

  @ApiPropertyOptional({ nullable: true })
  nickname!: string | null;

  @ApiPropertyOptional({ type: UserApprovalBankAccountDto, nullable: true })
  bankAccount!: UserApprovalBankAccountDto | null;
}

export class UserApprovalDetailDto extends UserApprovalListItemDto {
  @ApiProperty({
    description:
      '전체 주민등록번호 (`000000-0000000`) — 관리자 API 전용, 모든 관리자에게 공개 (2026-12-08 결정)',
  })
  residentRegistrationNumber!: string;

  @ApiProperty({ description: '마스킹된 주민등록번호 (앞 6자리 + *******)' })
  residentRegistrationNumberMasked!: string;

  @ApiProperty()
  birthDate!: string;

  @ApiProperty({ enum: GenderCode })
  genderCode!: GenderCode;

  @ApiProperty({ enum: MobileCarrier })
  mobileCarrier!: MobileCarrier;

  @ApiPropertyOptional({ nullable: true })
  approvedAt!: Date | null;

  @ApiPropertyOptional({ nullable: true })
  approvedByUserId!: string | null;

  @ApiPropertyOptional({ nullable: true })
  rejectedAt!: Date | null;

  @ApiPropertyOptional({ nullable: true })
  rejectionReason!: string | null;
}
