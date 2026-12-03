import { ApiProperty } from '@nestjs/swagger';
import { Matches } from 'class-validator';

export class ChangeTransactionPinDto {
  @ApiProperty({ example: '123456', pattern: '^\\d{6}$' })
  @Matches(/^\d{6}$/)
  currentPin!: string;

  @ApiProperty({ example: '654321', pattern: '^\\d{6}$' })
  @Matches(/^\d{6}$/)
  newPin!: string;
}
