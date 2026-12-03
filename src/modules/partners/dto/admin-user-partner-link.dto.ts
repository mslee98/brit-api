import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

import { UserPartnerLinkStatus } from '../domain/enums/user-partner-link-status.enum';

/** Admin — 사용자↔업체 Embed 연결 목록 행 */
export class AdminUserPartnerLinkDto {
  @ApiProperty()
  linkId!: string;

  @ApiProperty()
  userId!: string;

  @ApiPropertyOptional({
    nullable: true,
    description: '업체 측 목록에서 채움',
  })
  userLoginId!: string | null;

  @ApiPropertyOptional({
    nullable: true,
    description: '업체 측 목록에서 채움',
  })
  userName!: string | null;

  @ApiProperty()
  partnerId!: string;

  @ApiProperty()
  partnerCode!: string;

  @ApiProperty()
  partnerName!: string;

  @ApiProperty()
  partnerUserKeyMasked!: string;

  @ApiProperty({ enum: UserPartnerLinkStatus })
  status!: UserPartnerLinkStatus;

  @ApiProperty()
  linkedAt!: string;

  @ApiPropertyOptional({ nullable: true })
  unlinkedAt!: string | null;
}
