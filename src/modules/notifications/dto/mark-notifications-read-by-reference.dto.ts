import { ApiProperty } from '@nestjs/swagger';
import { IsEnum, IsUUID } from 'class-validator';

import { NotificationReferenceType } from '../domain/enums/notification-reference-type.enum';

export class MarkNotificationsReadByReferenceDto {
  @ApiProperty({
    enum: NotificationReferenceType,
    description: '알림이 가리키는 대상 종류 (예: TRADE)',
  })
  @IsEnum(NotificationReferenceType)
  referenceType!: NotificationReferenceType;

  @ApiProperty({ format: 'uuid', description: '대상 id (예: tradeId)' })
  @IsUUID()
  referenceId!: string;
}
