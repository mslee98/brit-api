import { ApiProperty } from '@nestjs/swagger';
import { Matches } from 'class-validator';

import { FindLoginIdDto } from './find-login-id.dto';

export class VerifyRecoveryPinDto extends FindLoginIdDto {
  @ApiProperty({ example: '123456', description: '거래 PIN 6자리' })
  @Matches(/^\d{6}$/)
  pin!: string;
}
