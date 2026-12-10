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
import {
  DashboardPeriodQueryDto,
  PartnerDashboardRankingQueryDto,
  PartnerDashboardSeriesQueryDto,
  PartnerDashboardSummaryQueryDto,
} from './dto/dashboard-query.dto';
import { PartnerDashboardIntegrityResponseDto } from './dto/partner-dashboard-integrity-response.dto';
import { PartnerDashboardLimitedPoliciesResponseDto } from './dto/partner-dashboard-limited-policies-response.dto';
import { PartnerDashboardRankingResponseDto } from './dto/partner-dashboard-ranking-response.dto';
import { PartnerDashboardRatesResponseDto } from './dto/partner-dashboard-rates-response.dto';
import { PartnerDashboardReceivablesResponseDto } from './dto/partner-dashboard-receivables-response.dto';
import { PartnerDashboardJobsResponseDto } from './dto/partner-dashboard-jobs-response.dto';
import { PartnerDashboardSeriesResponseDto } from './dto/partner-dashboard-series-response.dto';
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

  @Get('receivables')
  @ApiOperation({
    summary: '업체 대시보드 — 받을 돈(미정산), 지금 기준 (리더/SYS_ADMIN)',
  })
  @ApiOkResponse({ type: PartnerDashboardReceivablesResponseDto })
  async getReceivables(
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<PartnerDashboardReceivablesResponseDto> {
    await this.adminAccessService.assertIsLeaderOrSysAdmin(user);
    return this.partnerDashboardService.getReceivables();
  }

  @Get('jobs')
  @ApiOperation({
    summary:
      '업체 대시보드 — 지급 작업 이상(멈춤·확인 대기·반복 예외·긴급 중단), 지금 기준 (리더/SYS_ADMIN)',
  })
  @ApiOkResponse({ type: PartnerDashboardJobsResponseDto })
  async getJobs(
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<PartnerDashboardJobsResponseDto> {
    await this.adminAccessService.assertIsLeaderOrSysAdmin(user);
    return this.partnerDashboardService.getJobs();
  }

  @Get('series')
  @ApiOperation({
    summary: '업체 대시보드 — 수수료·원금 추이 (리더/SYS_ADMIN)',
  })
  @ApiOkResponse({ type: PartnerDashboardSeriesResponseDto })
  async getSeries(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: PartnerDashboardSeriesQueryDto,
  ): Promise<PartnerDashboardSeriesResponseDto> {
    await this.adminAccessService.assertIsLeaderOrSysAdmin(user);
    return this.partnerDashboardService.getSeries(query);
  }

  @Get('ranking')
  @ApiOperation({
    summary: '업체 대시보드 — 업체별 순위·합계 (리더/SYS_ADMIN)',
  })
  @ApiOkResponse({ type: PartnerDashboardRankingResponseDto })
  async getRanking(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: PartnerDashboardRankingQueryDto,
  ): Promise<PartnerDashboardRankingResponseDto> {
    await this.adminAccessService.assertIsLeaderOrSysAdmin(user);
    return this.partnerDashboardService.getRanking(query);
  }

  @Get('limited-policies')
  @ApiOperation({
    summary: '업체 대시보드 — 기간 한정 요율의 비용·참고 효과 (리더/SYS_ADMIN)',
  })
  @ApiOkResponse({ type: PartnerDashboardLimitedPoliciesResponseDto })
  async getLimitedPolicies(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: DashboardPeriodQueryDto,
  ): Promise<PartnerDashboardLimitedPoliciesResponseDto> {
    await this.adminAccessService.assertIsLeaderOrSysAdmin(user);
    return this.partnerDashboardService.getLimitedPolicies(query);
  }
}
