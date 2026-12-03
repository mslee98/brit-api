import { ApiProperty } from '@nestjs/swagger';

export class NotificationPreferencesResponseDto {
  @ApiProperty()
  tradePush!: boolean;

  @ApiProperty()
  disputePush!: boolean;

  @ApiProperty()
  registrationPush!: boolean;
}
