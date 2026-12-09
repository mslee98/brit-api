import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';

import { Roles } from '../../common/decorators/roles.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import { ActiveAdminGuard } from '../admins/guards/active-admin.guard';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { UserRole } from '../users/domain/enums/user-role.enum';
import {
  DashboardPeriodQueryDto,
  DashboardSeriesQueryDto,
  MemberDashboardTopQueryDto,
} from './dto/dashboard-query.dto';
import { MemberDashboardBreakdownsResponseDto } from './dto/member-dashboard-breakdowns-response.dto';
import { MemberDashboardHealthResponseDto } from './dto/member-dashboard-health-response.dto';
import { MemberDashboardLiveResponseDto } from './dto/member-dashboard-live-response.dto';
import { MemberDashboardSeriesResponseDto } from './dto/member-dashboard-series-response.dto';
import { MemberDashboardTopResponseDto } from './dto/member-dashboard-top-response.dto';
import { MemberDashboardSummaryResponseDto } from './dto/member-dashboard-summary-response.dto';
import { MemberDashboardService } from './member-dashboard.service';

/** 회원 대시보드 — 활성 관리자 전원 (D-1: 업체 대시보드만 리더·SYS_ADMIN) */
@ApiTags('admin-dashboards')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard, ActiveAdminGuard)
@Roles(UserRole.ADMIN, UserRole.SYS_ADMIN)
@Controller('admin/dashboards/members')
export class AdminMemberDashboardController {
  constructor(
    private readonly memberDashboardService: MemberDashboardService,
  ) {}

  @Get('summary')
  @ApiOperation({
    summary: '회원 대시보드 — 이용 규모·실패·분쟁·회원 흐름',
  })
  @ApiOkResponse({ type: MemberDashboardSummaryResponseDto })
  getSummary(
    @Query() query: DashboardPeriodQueryDto,
  ): Promise<MemberDashboardSummaryResponseDto> {
    return this.memberDashboardService.getSummary(query);
  }

  @Get('live')
  @ApiOperation({
    summary: '회원 대시보드 — 지금 매칭·거래소·진행 중·멈춘 거래',
  })
  @ApiOkResponse({ type: MemberDashboardLiveResponseDto })
  getLive(): Promise<MemberDashboardLiveResponseDto> {
    return this.memberDashboardService.getLive();
  }

  @Get('health')
  @ApiOperation({
    summary: '회원 대시보드 — 문제 신호·퍼널·단계별 시간',
  })
  @ApiOkResponse({ type: MemberDashboardHealthResponseDto })
  getHealth(
    @Query() query: DashboardPeriodQueryDto,
  ): Promise<MemberDashboardHealthResponseDto> {
    return this.memberDashboardService.getHealth(query);
  }

  @Get('breakdowns')
  @ApiOperation({
    summary:
      '회원 대시보드 — 취소·분쟁·매칭 실패·거절 사유, 요청 결말, 거래 경로',
  })
  @ApiOkResponse({ type: MemberDashboardBreakdownsResponseDto })
  getBreakdowns(
    @Query() query: DashboardPeriodQueryDto,
  ): Promise<MemberDashboardBreakdownsResponseDto> {
    return this.memberDashboardService.getBreakdowns(query);
  }

  @Get('series')
  @ApiOperation({
    summary: '회원 대시보드 — 완료·생성·취소·분쟁 추이',
  })
  @ApiOkResponse({ type: MemberDashboardSeriesResponseDto })
  getSeries(
    @Query() query: DashboardSeriesQueryDto,
  ): Promise<MemberDashboardSeriesResponseDto> {
    return this.memberDashboardService.getSeries(query);
  }

  @Get('top')
  @ApiOperation({
    summary: '회원 대시보드 — 구매·판매 금액, 분쟁·취소 건수 상위 회원',
  })
  @ApiOkResponse({ type: MemberDashboardTopResponseDto })
  getTop(
    @Query() query: MemberDashboardTopQueryDto,
  ): Promise<MemberDashboardTopResponseDto> {
    return this.memberDashboardService.getTop(query);
  }
}
