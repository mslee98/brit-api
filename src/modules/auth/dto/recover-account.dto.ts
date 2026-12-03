import { ApiProperty } from '@nestjs/swagger';
import { IsString, Matches, MaxLength, MinLength } from 'class-validator';

import { VerifyRecoveryPinDto } from './verify-recovery-pin.dto';

export class RecoverAccountDto extends VerifyRecoveryPinDto {
  @ApiProperty({ example: 'NewPass12', minLength: 8, maxLength: 72 })
  @IsString()
  @MinLength(8)
  @MaxLength(72)
  newLoginPassword!: string;
}
