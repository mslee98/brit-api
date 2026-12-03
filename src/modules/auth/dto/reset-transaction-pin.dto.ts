import { ApiProperty } from '@nestjs/swagger';
import { Matches } from 'class-validator';

import { FindLoginIdDto } from './find-login-id.dto';

export class ResetTransactionPinDto extends FindLoginIdDto {
  @ApiProperty({ example: '654321', description: '새 거래 PIN 6자리' })
  @Matches(/^\d{6}$/)
  newPin!: string;
}
