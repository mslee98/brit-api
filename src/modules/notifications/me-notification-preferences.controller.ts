import { Body, Controller, Get, Patch, UseGuards } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';

import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../../common/types/authenticated-user';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { NotificationPreferencesResponseDto } from './dto/notification-preferences-response.dto';
import { UpdateNotificationPreferencesDto } from './dto/update-notification-preferences.dto';
import { NotificationService } from './notification.service';

@ApiTags('me-notification-preferences')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('me/notification-preferences')
export class MeNotificationPreferencesController {
  constructor(private readonly notificationService: NotificationService) {}

  @Get()
  @ApiOperation({ summary: '내 Web Push preference 조회' })
  @ApiOkResponse({ type: NotificationPreferencesResponseDto })
  get(@CurrentUser() user: AuthenticatedUser) {
    return this.notificationService.getPreferences(user.userId);
  }

  @Patch()
  @ApiOperation({ summary: '내 Web Push preference 부분 갱신' })
  @ApiOkResponse({ type: NotificationPreferencesResponseDto })
  patch(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: UpdateNotificationPreferencesDto,
  ) {
    return this.notificationService.updatePreferences(user.userId, body);
  }
}
