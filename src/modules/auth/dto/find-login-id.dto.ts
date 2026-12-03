import { ApiProperty } from '@nestjs/swagger';
import { IsString, Matches, MaxLength, MinLength } from 'class-validator';

export class FindLoginIdDto {
  @ApiProperty({ example: '01012345678' })
  @IsString()
  @MinLength(10)
  @MaxLength(20)
  phone!: string;

  @ApiProperty({ example: '9012', pattern: '^\\d{4}$' })
  @Matches(/^\d{4}$/)
  accountNumberLast4!: string;

  @ApiProperty({ example: '김브릿' })
  @IsString()
  @MinLength(2)
  @MaxLength(50)
  name!: string;

  @ApiProperty({ example: '1990-01-01', description: 'YYYY-MM-DD' })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  birthDate!: string;
}
