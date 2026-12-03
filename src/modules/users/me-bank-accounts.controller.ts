import { Body, Controller, HttpCode, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';

import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../../common/types/authenticated-user';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RequestBankAccountChangeDto } from './dto/request-bank-account-change.dto';
import { UserService } from './user.service';

@ApiTags('me-bank-accounts')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('me/bank-accounts')
export class MeBankAccountsController {
  constructor(private readonly userService: UserService) {}

  @Post()
  @HttpCode(200)
  @ApiOperation({ summary: '계좌 변경 신청 (PIN 확인 · 심사 대기)' })
  requestChange(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: RequestBankAccountChangeDto,
  ) {
    return this.userService.requestBankAccountChange(user.userId, body);
  }
}
