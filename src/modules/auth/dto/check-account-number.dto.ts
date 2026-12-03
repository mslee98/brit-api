import { ApiProperty } from '@nestjs/swagger';
import { IsString, Matches, MinLength } from 'class-validator';

export class CheckAccountNumberDto {
  @ApiProperty({ example: '123456789012' })
  @IsString()
  @Matches(/^\d+$/)
  @MinLength(10)
  bankAccountNumber!: string;
}
