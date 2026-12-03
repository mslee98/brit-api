import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsOptional } from 'class-validator';

export class UpdateNotificationPreferencesDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  tradePush?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  disputePush?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  registrationPush?: boolean;
}
