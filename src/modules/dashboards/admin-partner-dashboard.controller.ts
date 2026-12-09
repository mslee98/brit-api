import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import {
  ApiBearerAuth,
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
import { PartnerDashboardSummaryQueryDto } from './dto/dashboard-query.dto';
import { PartnerDashboardIntegrityResponseDto } from './dto/partner-dashboard-integrity-response.dto';
import { PartnerDashboardRatesResponseDto } from './dto/partner-dashboard-rates-response.dto';
import { PartnerDashboardSummaryResponseDto } from './dto/partner-dashboard-summary-response.dto';
import { PartnerDashboardService } from './partner-dashboard.service';

/** 업체 대시보드 — 리더·SYS_ADMIN만 (D-4) */
@ApiTags('admin-dashboards')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard, ActiveAdminGuard)
@Roles(UserRole.ADMIN, UserRole.SYS_ADMIN)
@Controller('admin/dashboards/partners')
export class AdminPartnerDashboardController {
  constructor(
    private readonly partnerDashboardService: PartnerDashboardService,
    private readonly adminAccessService: AdminAccessService,
  ) {}

  @Get('summary')
  @ApiOperation({
    summary: '업체 대시보드 — 수익·전환 규모·전환율 (리더/SYS_ADMIN)',
  })
  @ApiOkResponse({ type: PartnerDashboardSummaryResponseDto })
  async getSummary(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: PartnerDashboardSummaryQueryDto,
  ): Promise<PartnerDashboardSummaryResponseDto> {
    await this.adminAccessService.assertIsLeaderOrSysAdmin(user);
    return this.partnerDashboardService.getSummary(query);
  }

  @Get('integrity')
  @ApiOperation({
    summary: '업체 대시보드 — 수익 누락·정책 감시, 지금 기준 (리더/SYS_ADMIN)',
  })
  @ApiOkResponse({ type: PartnerDashboardIntegrityResponseDto })
  async getIntegrity(
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<PartnerDashboardIntegrityResponseDto> {
    await this.adminAccessService.assertIsLeaderOrSysAdmin(user);
    return this.partnerDashboardService.getIntegrity();
  }

  @Get('rates')
  @ApiOperation({
    summary:
      '업체 대시보드 — 업체별 지금 요율·계약·끝난 뒤 요율 (리더/SYS_ADMIN)',
  })
  @ApiOkResponse({ type: PartnerDashboardRatesResponseDto })
  async getRates(
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<PartnerDashboardRatesResponseDto> {
    await this.adminAccessService.assertIsLeaderOrSysAdmin(user);
    return this.partnerDashboardService.getRates();
  }
}
