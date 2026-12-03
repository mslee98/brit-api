import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';

import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import type { AuthenticatedUser } from '../../common/types/authenticated-user';
import { resolveClientIp } from '../../common/utils/client-ip.util';
import { ActiveAdminGuard } from '../admins/guards/active-admin.guard';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { AdminUserPartnerLinkDto } from '../partners/dto/admin-user-partner-link.dto';
import { PartnerExchangeService } from '../partners/partner-exchange.service';
import { UserRole } from './domain/enums/user-role.enum';
import {
  AdminBankAccountReviewListItemDto,
  SearchAdminBankAccountReviewsDto,
} from './dto/admin-bank-account-review.dto';
import { AdminUserOpsSnapshotDto } from './dto/admin-user-ops-snapshot.dto';
import { RejectBankAccountChangeDto } from './dto/reject-bank-account-change.dto';
import { SearchAdminUsersDto } from './dto/search-admin-users.dto';
import { SuspendUserDto } from './dto/suspend-user.dto';
import { WithdrawUserDto } from './dto/withdraw-user.dto';
import { UserService } from './user.service';

@ApiTags('admin-users')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard, ActiveAdminGuard)
@Roles(UserRole.ADMIN, UserRole.SYS_ADMIN)
@Controller('admin/users')
export class AdminUserController {
  constructor(
    private readonly userService: UserService,
    private readonly partnerExchangeService: PartnerExchangeService,
  ) {}

  @Get()
  @ApiOperation({ summary: '관리자 사용자 목록·검색' })
  search(@Query() query: SearchAdminUsersDto) {
    return this.userService.searchUsers(query);
  }

  /** `:userId` 보다 위에 두어 path 충돌 방지 */
  @Get('bank-account-reviews')
  @ApiOperation({
    summary: '계좌 변경 심사 대기 목록 (replaces 있는 PENDING)',
  })
  @ApiOkResponse({ type: [AdminBankAccountReviewListItemDto] })
  listBankAccountReviews(@Query() query: SearchAdminBankAccountReviewsDto) {
    return this.userService.listAdminBankAccountReviews(query);
  }

  @Get(':userId/ops-snapshot')
  @ApiOperation({
    summary: '관리자 사용자 운영 요약 (Coin·거래·분쟁·계좌·세션)',
  })
  @ApiOkResponse({ type: AdminUserOpsSnapshotDto })
  getOpsSnapshot(@Param('userId', ParseUUIDPipe) userId: string) {
    return this.userService.getAdminOpsSnapshot(userId);
  }

  @Get(':userId/partner-links')
  @ApiOperation({
    summary: '사용자 ↔ 업체 Embed 연결 목록 (ACTIVE+UNLINKED)',
  })
  @ApiOkResponse({ type: [AdminUserPartnerLinkDto] })
  listPartnerLinks(@Param('userId', ParseUUIDPipe) userId: string) {
    return this.partnerExchangeService.listLinksForAdminByUser(userId);
  }

  @Get(':userId')
  @ApiOperation({ summary: '관리자 사용자 상세' })
  getDetail(@Param('userId', ParseUUIDPipe) userId: string) {
    return this.userService.getAdminUserDetail(userId);
  }

  @Post(':userId/suspend')
  @HttpCode(200)
  @ApiOperation({ summary: '사용자 이용 정지 (세션 일괄 revoke)' })
  suspend(
    @CurrentUser() admin: AuthenticatedUser,
    @Param('userId', ParseUUIDPipe) userId: string,
    @Body() body: SuspendUserDto,
  ) {
    return this.userService.suspendUser(admin.userId, userId, body.reason);
  }

  @Post(':userId/unsuspend')
  @HttpCode(204)
  @ApiOperation({ summary: '사용자 이용 정지 해제' })
  async unsuspend(
    @CurrentUser() admin: AuthenticatedUser,
    @Param('userId', ParseUUIDPipe) userId: string,
  ): Promise<void> {
    await this.userService.unsuspendUser(admin.userId, userId);
  }

  @Post(':userId/sessions/terminate-all')
  @HttpCode(200)
  @ApiOperation({ summary: '사용자 로그인 세션 전부 종료' })
  terminateAllSessions(
    @CurrentUser() admin: AuthenticatedUser,
    @Param('userId', ParseUUIDPipe) userId: string,
    @Req() req: Request,
  ) {
    return this.userService.terminateAllSessions(
      admin.userId,
      userId,
      resolveClientIp(req),
    );
  }

  @Post(':userId/withdraw')
  @HttpCode(200)
  @ApiOperation({ summary: '사용자 강제 탈퇴 (상태만, 세션 revoke)' })
  withdraw(
    @CurrentUser() admin: AuthenticatedUser,
    @Param('userId', ParseUUIDPipe) userId: string,
    @Body() body: WithdrawUserDto,
  ) {
    return this.userService.withdrawUser(admin.userId, userId, body.reason);
  }

  @Post(':userId/bank-accounts/:bankAccountId/approve')
  @HttpCode(200)
  @ApiOperation({
    summary: 'ACTIVE 사용자 계좌 변경 승인 (이전 ACTIVE → RETIRED)',
  })
  approveBankAccountChange(
    @CurrentUser() admin: AuthenticatedUser,
    @Param('userId', ParseUUIDPipe) userId: string,
    @Param('bankAccountId', ParseUUIDPipe) bankAccountId: string,
  ) {
    return this.userService.approveBankAccountChange(
      admin.userId,
      userId,
      bankAccountId,
    );
  }

  @Post(':userId/bank-accounts/:bankAccountId/reject')
  @HttpCode(200)
  @ApiOperation({ summary: 'ACTIVE 사용자 계좌 변경 거절' })
  rejectBankAccountChange(
    @CurrentUser() admin: AuthenticatedUser,
    @Param('userId', ParseUUIDPipe) userId: string,
    @Param('bankAccountId', ParseUUIDPipe) bankAccountId: string,
    @Body() body: RejectBankAccountChangeDto,
  ) {
    return this.userService.rejectBankAccountChange(
      admin.userId,
      userId,
      bankAccountId,
      body,
    );
  }
}
