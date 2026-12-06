import {
  Body,
  Controller,
  Get,
  HttpCode,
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
import { Roles } from '../../common/decorators/roles.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import type { AuthenticatedUser } from '../../common/types/authenticated-user';
import { AdminAccessService } from '../admins/admin-access.service';
import { ActiveAdminGuard } from '../admins/guards/active-admin.guard';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { UserRole } from '../users/domain/enums/user-role.enum';
import {
  AdminAssignSupportDto,
  AdminCreateSupportMessageDto,
  AdminSupportConversationListDto,
  AdminSupportConversationListItemDto,
  AdminSupportMessageDto,
  AdminSupportMessageListDto,
  EscalateSupportDto,
  SearchAdminSupportConversationsDto,
  SearchSupportMessagesDto,
} from './dto/support-conversation.dto';
import { SupportService } from './support.service';

@ApiTags('admin-support')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard, ActiveAdminGuard)
@Roles(UserRole.ADMIN, UserRole.SYS_ADMIN)
@Controller('admin/support/conversations')
export class AdminSupportController {
  constructor(
    private readonly supportService: SupportService,
    private readonly adminAccessService: AdminAccessService,
  ) {}

  @Get()
  @ApiOperation({ summary: '일반 CS 상담 큐' })
  @ApiOkResponse({ type: AdminSupportConversationListDto })
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: SearchAdminSupportConversationsDto,
  ): Promise<AdminSupportConversationListDto> {
    return this.supportService.listAdminConversations(query, user.userId);
  }

  @Get(':conversationId/messages')
  @ApiOperation({ summary: '상담 채팅·내부메모 목록' })
  @ApiOkResponse({ type: AdminSupportMessageListDto })
  listMessages(
    @Param('conversationId', ParseUUIDPipe) conversationId: string,
    @Query() query: SearchSupportMessagesDto,
  ): Promise<AdminSupportMessageListDto> {
    return this.supportService.listAdminMessages(conversationId, query);
  }

  @Post(':conversationId/messages')
  @ApiOperation({ summary: '공개 메시지 또는 내부 메모' })
  @ApiCreatedResponse({ type: AdminSupportMessageDto })
  createMessage(
    @CurrentUser() user: AuthenticatedUser,
    @Param('conversationId', ParseUUIDPipe) conversationId: string,
    @Body() dto: AdminCreateSupportMessageDto,
  ): Promise<AdminSupportMessageDto> {
    return this.supportService.postAdminMessage(
      user.userId,
      conversationId,
      dto,
    );
  }

  @Get(':conversationId')
  @ApiOperation({ summary: '상담 상세' })
  @ApiOkResponse({ type: AdminSupportConversationListItemDto })
  getOne(
    @Param('conversationId', ParseUUIDPipe) conversationId: string,
  ): Promise<AdminSupportConversationListItemDto> {
    return this.supportService.getAdminConversation(conversationId);
  }

  @Post(':conversationId/assign')
  @HttpCode(200)
  @ApiOperation({ summary: '상담 배정 (본인 수령. 타인 지정은 리더/SYS_ADMIN)' })
  @ApiOkResponse({ type: AdminSupportConversationListItemDto })
  async assign(
    @CurrentUser() user: AuthenticatedUser,
    @Param('conversationId', ParseUUIDPipe) conversationId: string,
    @Body() dto: AdminAssignSupportDto,
  ): Promise<AdminSupportConversationListItemDto> {
    const assigneeUserId = dto.adminUserId ?? user.userId;
    if (assigneeUserId !== user.userId) {
      await this.adminAccessService.assertIsLeaderOrSysAdmin(user);
      await this.adminAccessService.assertActiveAdmin(assigneeUserId);
    }
    return this.supportService.assign(
      user.userId,
      conversationId,
      assigneeUserId,
    );
  }

  @Post(':conversationId/takeover')
  @HttpCode(200)
  @ApiOperation({ summary: '상담 인수 (리더/SYS_ADMIN)' })
  @ApiOkResponse({ type: AdminSupportConversationListItemDto })
  async takeover(
    @CurrentUser() user: AuthenticatedUser,
    @Param('conversationId', ParseUUIDPipe) conversationId: string,
  ): Promise<AdminSupportConversationListItemDto> {
    await this.adminAccessService.assertIsLeaderOrSysAdmin(user);
    return this.supportService.takeover(user.userId, conversationId);
  }

  @Post(':conversationId/hold')
  @HttpCode(200)
  @ApiOperation({ summary: '상담 보류 (opsStatus=ON_HOLD)' })
  @ApiOkResponse({ type: AdminSupportConversationListItemDto })
  hold(
    @Param('conversationId', ParseUUIDPipe) conversationId: string,
  ): Promise<AdminSupportConversationListItemDto> {
    return this.supportService.hold(conversationId);
  }

  @Post(':conversationId/close')
  @HttpCode(200)
  @ApiOperation({ summary: '상담 종료 (Trade/Dispute 불변)' })
  @ApiOkResponse({ type: AdminSupportConversationListItemDto })
  close(
    @Param('conversationId', ParseUUIDPipe) conversationId: string,
  ): Promise<AdminSupportConversationListItemDto> {
    return this.supportService.close(conversationId);
  }

  @Post(':conversationId/escalate')
  @HttpCode(200)
  @ApiOperation({ summary: '다른 업무로 연결 (링크만, 종결 상태 공유 금지)' })
  @ApiOkResponse({ type: AdminSupportConversationListItemDto })
  escalate(
    @Param('conversationId', ParseUUIDPipe) conversationId: string,
    @Body() dto: EscalateSupportDto,
  ): Promise<AdminSupportConversationListItemDto> {
    return this.supportService.escalate(conversationId, dto);
  }
}
