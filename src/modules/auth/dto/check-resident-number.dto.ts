import { ApiProperty } from '@nestjs/swagger';
import { Matches } from 'class-validator';

export class CheckResidentNumberDto {
  @ApiProperty({ example: '900101-1234567' })
  @Matches(/^\d{6}-\d{7}$/)
  residentRegistrationNumber!: string;
}
