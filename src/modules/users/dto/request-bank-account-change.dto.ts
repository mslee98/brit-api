import { ApiProperty } from '@nestjs/swagger';
import { IsString, Matches, MaxLength, MinLength } from 'class-validator';

export class RequestBankAccountChangeDto {
  @ApiProperty({ example: '123456', pattern: '^\\d{6}$' })
  @Matches(/^\d{6}$/)
  pin!: string;

  @ApiProperty({ example: '090' })
  @IsString()
  @MinLength(2)
  @MaxLength(20)
  bankCode!: string;

  @ApiProperty({ example: '123456789012' })
  @IsString()
  @MinLength(10)
  @MaxLength(30)
  accountNumber!: string;
}
