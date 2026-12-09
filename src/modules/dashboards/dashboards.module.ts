import { Module } from '@nestjs/common';

import { AdminsModule } from '../admins/admins.module';
import { AuthGuardsModule } from '../auth/auth-guards.module';
import { AdminMemberDashboardController } from './admin-member-dashboard.controller';
import { AdminPartnerDashboardController } from './admin-partner-dashboard.controller';
import { MemberDashboardService } from './member-dashboard.service';
import { PartnerDashboardService } from './partner-dashboard.service';

/**
 * 어드민 대시보드 조회 전용 모듈. Read-only (p0-admin-dashboard.md).
 * 원본 테이블을 SQL로 직접 읽고 Trades·Partners 등 도메인 모듈의 Repository는 주입하지 않는다.
 */
@Module({
  imports: [AuthGuardsModule, AdminsModule],
  controllers: [
    AdminMemberDashboardController,
    AdminPartnerDashboardController,
  ],
  providers: [MemberDashboardService, PartnerDashboardService],
})
export class DashboardsModule {}
