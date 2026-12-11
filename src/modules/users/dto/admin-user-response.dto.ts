import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

import { GenderCode } from '../domain/enums/gender-code.enum';
import { MobileCarrier } from '../domain/enums/mobile-carrier.enum';
import { UserBankAccountStatus } from '../domain/enums/user-bank-account-status.enum';
import { UserStatus } from '../domain/enums/user-status.enum';
import { AdminWalletStatusView } from './admin-user-ops-snapshot.dto';
import { RegistrationBankRejectionDto } from './user-approval-response.dto';

export class AdminUserListItemDto {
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

  @ApiPropertyOptional({ nullable: true })
  lastLoginAt!: Date | null;

  @ApiProperty()
  name!: string;

  @ApiPropertyOptional({ nullable: true })
  nickname!: string | null;

  /** ACTIVE 계좌 status. 없으면 가입용 PENDING_APPROVAL, 그것도 없으면 null (추정 금지) */
  @ApiPropertyOptional({
    enum: UserBankAccountStatus,
    nullable: true,
  })
  bankStatus!: UserBankAccountStatus | null;

  @ApiProperty({ enum: AdminWalletStatusView })
  walletStatus!: AdminWalletStatusView;

  /** PENDING_APPROVAL + replacesBankAccountId (계좌 변경 신청) */
  @ApiProperty()
  pendingBankAccountChange!: boolean;
}

export class AdminUserDetailDto extends AdminUserListItemDto {
  @ApiProperty({
    description:
      '전체 주민등록번호 (`000000-0000000`) — 관리자 API 전용, 모든 관리자에게 공개 (2026-12-08 결정)',
  })
  residentRegistrationNumber!: string;

  @ApiProperty({ description: '마스킹된 주민등록번호' })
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

  @ApiPropertyOptional({ nullable: true })
  suspendedAt!: Date | null;

  @ApiPropertyOptional({ nullable: true })
  suspensionReason!: string | null;

  @ApiPropertyOptional({ nullable: true })
  suspendedByUserId!: string | null;

  @ApiPropertyOptional({ nullable: true })
  withdrawnAt!: Date | null;

  @ApiPropertyOptional({ nullable: true })
  withdrawalReason!: string | null;

  @ApiPropertyOptional({
    type: RegistrationBankRejectionDto,
    nullable: true,
    description:
      '가입 심사 중 계좌만 반려돼 재제출을 기다리면 반려 정보, 아니면 null',
  })
  registrationBankRejection!: RegistrationBankRejectionDto | null;
}
