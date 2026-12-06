import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';

import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../../common/types/authenticated-user';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import {
  CreateSupportConversationDto,
  CreateSupportMessageDto,
  SearchSupportMessagesDto,
  SupportConversationDto,
  SupportConversationListDto,
  SupportMessageDto,
  SupportMessageListDto,
} from './dto/support-conversation.dto';
import { SupportService } from './support.service';

@ApiTags('support')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('support/conversations')
export class SupportController {
  constructor(private readonly supportService: SupportService) {}

  @Post()
  @ApiOperation({
    summary: '상담 세션 생성 또는 열린 세션 재사용',
  })
  @ApiCreatedResponse({ type: SupportConversationDto })
  open(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateSupportConversationDto,
  ): Promise<SupportConversationDto> {
    return this.supportService.openOrResumeConversation(user.userId, dto);
  }

  @Get()
  @ApiOperation({ summary: '내 상담 목록' })
  @ApiOkResponse({ type: SupportConversationListDto })
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: SearchSupportMessagesDto,
  ): Promise<SupportConversationListDto> {
    return this.supportService.listMyConversations(user.userId, query);
  }

  @Get(':conversationId/messages')
  @ApiOperation({ summary: '상담 메시지 목록 (내부메모 제외)' })
  @ApiOkResponse({ type: SupportMessageListDto })
  listMessages(
    @CurrentUser() user: AuthenticatedUser,
    @Param('conversationId', ParseUUIDPipe) conversationId: string,
    @Query() query: SearchSupportMessagesDto,
  ): Promise<SupportMessageListDto> {
    return this.supportService.listMyMessages(
      user.userId,
      conversationId,
      query,
    );
  }

  @Post(':conversationId/messages')
  @ApiOperation({ summary: '상담 메시지 전송' })
  @ApiCreatedResponse({ type: SupportMessageDto })
  createMessage(
    @CurrentUser() user: AuthenticatedUser,
    @Param('conversationId', ParseUUIDPipe) conversationId: string,
    @Body() dto: CreateSupportMessageDto,
  ): Promise<SupportMessageDto> {
    return this.supportService.postMyMessage(
      user.userId,
      conversationId,
      dto,
    );
  }

  @Get(':conversationId')
  @ApiOperation({ summary: '내 상담 요약' })
  @ApiOkResponse({ type: SupportConversationDto })
  getOne(
    @CurrentUser() user: AuthenticatedUser,
    @Param('conversationId', ParseUUIDPipe) conversationId: string,
  ): Promise<SupportConversationDto> {
    return this.supportService.getMyConversation(user.userId, conversationId);
  }
}
