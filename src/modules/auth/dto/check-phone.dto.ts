import { ApiProperty } from '@nestjs/swagger';
import { Matches } from 'class-validator';

export class CheckPhoneDto {
  @ApiProperty({ example: '01012345678' })
  @Matches(/^01[016789]\d{7,8}$/)
  phone!: string;
}
