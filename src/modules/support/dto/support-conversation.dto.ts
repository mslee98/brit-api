import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
} from 'class-validator';

import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto';
import type { PaginationMeta } from '../../../common/dto/pagination-query.dto';
import {
  SUPPORT_LEAF_ID_MAX_LENGTH,
  SUPPORT_MESSAGE_MAX_LENGTH,
  SUPPORT_SOURCE_MAX_LENGTH,
  SUPPORT_TOPIC_MAX_LENGTH,
} from '../domain/constants/support.constants';
import { SupportConversationStatus } from '../domain/enums/support-conversation-status.enum';
import { SupportEscalatedTo } from '../domain/enums/support-escalated-to.enum';
import { SupportMessageAuthorType } from '../domain/enums/support-message-author-type.enum';
import { SupportOpsStatus } from '../domain/enums/support-ops-status.enum';

export class CreateSupportConversationDto {
  @ApiPropertyOptional({ maxLength: SUPPORT_TOPIC_MAX_LENGTH })
  @IsOptional()
  @IsString()
  @MaxLength(SUPPORT_TOPIC_MAX_LENGTH)
  topic?: string;

  @ApiPropertyOptional({ maxLength: SUPPORT_LEAF_ID_MAX_LENGTH })
  @IsOptional()
  @IsString()
  @MaxLength(SUPPORT_LEAF_ID_MAX_LENGTH)
  leafId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  tradeId?: string;

  @ApiPropertyOptional({ maxLength: SUPPORT_SOURCE_MAX_LENGTH })
  @IsOptional()
  @IsString()
  @MaxLength(SUPPORT_SOURCE_MAX_LENGTH)
  source?: string;
}

export class CreateSupportMessageDto {
  @ApiProperty({ minLength: 1, maxLength: SUPPORT_MESSAGE_MAX_LENGTH })
  @IsString()
  @MinLength(1)
  @MaxLength(SUPPORT_MESSAGE_MAX_LENGTH)
  body!: string;
}

export class AdminCreateSupportMessageDto extends CreateSupportMessageDto {
  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  isInternal?: boolean;
}

export class SearchSupportMessagesDto extends PaginationQueryDto {}

export class SearchAdminSupportConversationsDto extends PaginationQueryDto {
  @ApiPropertyOptional({ enum: SupportConversationStatus })
  @IsOptional()
  @IsEnum(SupportConversationStatus)
  status?: SupportConversationStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(SUPPORT_TOPIC_MAX_LENGTH)
  topic?: string;

  @ApiPropertyOptional({ description: '담당자 userId. me=본인' })
  @IsOptional()
  @IsString()
  assignee?: string;

  @ApiPropertyOptional({ description: 'true면 미배정만' })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  unassigned?: boolean;

  @ApiPropertyOptional({ description: 'true면 tradeId 있는 건만' })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  hasTrade?: boolean;
}

export class AdminAssignSupportDto {
  @ApiPropertyOptional({ description: '생략하면 본인 수령' })
  @IsOptional()
  @IsUUID()
  adminUserId?: string;
}

export class EscalateSupportDto {
  @ApiProperty({ enum: SupportEscalatedTo })
  @IsEnum(SupportEscalatedTo)
  target!: SupportEscalatedTo;

  @ApiPropertyOptional({ description: 'target=DISPUTE일 때 권장' })
  @IsOptional()
  @IsUUID()
  disputeId?: string;
}

export class PaginationMetaDto {
  @ApiProperty()
  page!: number;

  @ApiProperty()
  size!: number;

  @ApiProperty()
  totalItems!: number;

  @ApiProperty()
  totalPages!: number;
}

export class SupportConversationDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  userId!: string;

  @ApiProperty({ enum: SupportConversationStatus })
  status!: SupportConversationStatus;

  @ApiProperty({ enum: SupportOpsStatus })
  opsStatus!: SupportOpsStatus;

  @ApiPropertyOptional({ nullable: true })
  topic!: string | null;

  @ApiPropertyOptional({ nullable: true })
  leafId!: string | null;

  @ApiPropertyOptional({ nullable: true })
  tradeId!: string | null;

  @ApiPropertyOptional({ nullable: true })
  source!: string | null;

  @ApiPropertyOptional({ nullable: true })
  assigneeAdminId!: string | null;

  @ApiPropertyOptional({ nullable: true })
  escalatedDisputeId!: string | null;

  @ApiPropertyOptional({ enum: SupportEscalatedTo, nullable: true })
  escalatedTo!: SupportEscalatedTo | null;

  @ApiProperty()
  canChat!: boolean;

  @ApiProperty()
  lastMessageAt!: Date;

  @ApiProperty()
  createdAt!: Date;

  @ApiPropertyOptional({ nullable: true })
  closedAt!: Date | null;
}

export class SupportConversationListDto {
  @ApiProperty({ type: [SupportConversationDto] })
  items!: SupportConversationDto[];

  @ApiProperty({ type: PaginationMetaDto })
  pagination!: PaginationMeta;
}

export class AdminSupportConversationListItemDto extends SupportConversationDto {
  @ApiPropertyOptional({ nullable: true })
  userLoginId!: string | null;

  @ApiPropertyOptional({ nullable: true })
  userNickname!: string | null;
}

export class AdminSupportConversationListDto {
  @ApiProperty({ type: [AdminSupportConversationListItemDto] })
  items!: AdminSupportConversationListItemDto[];

  @ApiProperty({ type: PaginationMetaDto })
  pagination!: PaginationMeta;
}

export class SupportMessageDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ enum: SupportMessageAuthorType })
  authorType!: SupportMessageAuthorType;

  @ApiProperty()
  displayName!: string;

  @ApiProperty()
  isMine!: boolean;

  @ApiProperty()
  body!: string;

  @ApiProperty()
  createdAt!: Date;
}

export class SupportMessageListDto {
  @ApiProperty({ type: [SupportMessageDto] })
  items!: SupportMessageDto[];

  @ApiProperty({ type: PaginationMetaDto })
  pagination!: PaginationMeta;
}

export class AdminSupportMessageDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ enum: SupportMessageAuthorType })
  authorType!: SupportMessageAuthorType;

  @ApiPropertyOptional({ nullable: true })
  authorId!: string | null;

  @ApiProperty()
  isInternal!: boolean;

  @ApiProperty()
  body!: string;

  @ApiProperty()
  createdAt!: Date;
}

export class AdminSupportMessageListDto {
  @ApiProperty({ type: [AdminSupportMessageDto] })
  items!: AdminSupportMessageDto[];

  @ApiProperty({ type: PaginationMetaDto })
  pagination!: PaginationMeta;
}
