import { ApiProperty } from '@nestjs/swagger';
import { IsString, MaxLength, MinLength } from 'class-validator';

export class RejectBankAccountChangeDto {
  @ApiProperty({ example: '예금주 불일치' })
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  reason!: string;
}
