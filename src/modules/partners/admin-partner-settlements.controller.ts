import {
  Body,
  Controller,
  Get,
  Header,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Req,
  StreamableFile,
  UploadedFiles,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiCreatedResponse,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiProduces,
  ApiTags,
} from '@nestjs/swagger';
import type { Request } from 'express';
import { memoryStorage } from 'multer';

import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import type { AuthenticatedUser } from '../../common/types/authenticated-user';
import { inlineContentDisposition } from '../../common/utils/asset-file.util';
import { resolveClientIp } from '../../common/utils/client-ip.util';
import { ActiveAdminGuard } from '../admins/guards/active-admin.guard';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { UserRole } from '../users/domain/enums/user-role.enum';
import {
  SETTLEMENT_EVIDENCE_MAX_BYTES,
  SETTLEMENT_EVIDENCE_MAX_FILES_PER_REQUEST,
} from './domain/constants/partner-settlement.constants';
import {
  AllocatePartnerSettlementDepositDto,
  CancelPartnerSettlementDto,
  ChangePartnerSettlementPolicyDto,
  CreatePartnerSettlementStatementDto,
  RecordPartnerSettlementDepositDto,
  RecordPartnerSettlementRefundDto,
  SearchPartnerSettlementDepositsDto,
  SearchPartnerSettlementStatementsDto,
  VoidPartnerSettlementStatementDto,
} from './dto/partner-settlement-request.dto';
import {
  PartnerSettlementAllocationResponseDto,
  PartnerSettlementDepositDetailResponseDto,
  PartnerSettlementPolicyResponseDto,
  PartnerSettlementStatementDetailResponseDto,
  PartnerSettlementStatementResponseDto,
} from './dto/partner-settlement-response.dto';
import { PartnerSettlementDepositsService } from './partner-settlement-deposits.service';
import { PartnerSettlementPoliciesService } from './partner-settlement-policies.service';
import { PartnerSettlementStatementsService } from './partner-settlement-statements.service';

/**
 * AD-7 B 업체 정산 — 정산 정책 · 정산서 · 입금 확인.
 * 조회·등록·배분은 ADMIN, 무효·취소·반환 기록은 SYS_ADMIN.
 */
@ApiTags('admin-partner-settlements')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard, ActiveAdminGuard)
@Roles(UserRole.ADMIN, UserRole.SYS_ADMIN)
@Controller('admin/partners/:partnerId')
export class AdminPartnerSettlementsController {
  constructor(
    private readonly policiesService: PartnerSettlementPoliciesService,
    private readonly statementsService: PartnerSettlementStatementsService,
    private readonly depositsService: PartnerSettlementDepositsService,
  ) {}

  // ── 정산 정책 ───────────────────────────────────────────

  @Get('settlement-policy')
  @ApiOperation({ summary: '업체 정산 정책 (지금)' })
  @ApiOkResponse({ type: PartnerSettlementPolicyResponseDto })
  getPolicy(@Param('partnerId', ParseUUIDPipe) partnerId: string) {
    return this.policiesService.getCurrent(partnerId);
  }

  @Get('settlement-policy/history')
  @ApiOperation({ summary: '업체 정산 정책 변경 이력 (최신순)' })
  @ApiOkResponse({ type: [PartnerSettlementPolicyResponseDto] })
  listPolicyHistory(@Param('partnerId', ParseUUIDPipe) partnerId: string) {
    return this.policiesService.listHistory(partnerId);
  }

  @Put('settlement-policy')
  @ApiOperation({
    summary: '업체 정산 정책 변경 (사유 필수 · 이미 만든 정산서는 그대로)',
  })
  @ApiOkResponse({ type: PartnerSettlementPolicyResponseDto })
  changePolicy(
    @CurrentUser() admin: AuthenticatedUser,
    @Param('partnerId', ParseUUIDPipe) partnerId: string,
    @Body() body: ChangePartnerSettlementPolicyDto,
    @Req() req: Request,
  ) {
    return this.policiesService.change(
      admin.userId,
      partnerId,
      body,
      resolveClientIp(req),
    );
  }

  // ── 정산서 ─────────────────────────────────────────────

  @Get('settlement-statements')
  @ApiOperation({ summary: '정산서 목록 (기간 끝 최신순)' })
  listStatements(
    @Param('partnerId', ParseUUIDPipe) partnerId: string,
    @Query() query: SearchPartnerSettlementStatementsDto,
  ) {
    return this.statementsService.list(partnerId, query);
  }

  @Post('settlement-statements')
  @ApiOperation({
    summary:
      '정산서 수동 생성 — 마지막 정산서 끝 ~ periodEnd, 그 전 미귀속 수수료는 이월',
  })
  @ApiCreatedResponse({ type: PartnerSettlementStatementResponseDto })
  createStatement(
    @CurrentUser() admin: AuthenticatedUser,
    @Param('partnerId', ParseUUIDPipe) partnerId: string,
    @Body() body: CreatePartnerSettlementStatementDto,
    @Req() req: Request,
  ) {
    return this.statementsService.createManual(
      admin.userId,
      partnerId,
      new Date(body.periodEnd),
      resolveClientIp(req),
    );
  }

  @Get('settlement-statements/:statementId')
  @ApiOperation({ summary: '정산서 상세 (항목 · 배분 · 이력)' })
  @ApiOkResponse({ type: PartnerSettlementStatementDetailResponseDto })
  getStatement(
    @Param('partnerId', ParseUUIDPipe) partnerId: string,
    @Param('statementId', ParseUUIDPipe) statementId: string,
  ) {
    return this.statementsService.getDetail(partnerId, statementId);
  }

  @Post('settlement-statements/:statementId/void')
  @HttpCode(200)
  @Roles(UserRole.SYS_ADMIN)
  @ApiOperation({
    summary:
      '정산서 무효 (SYS_ADMIN · 배분이 있으면 거부 · 항목은 다음 정산서로 이월)',
  })
  @ApiOkResponse({ type: PartnerSettlementStatementResponseDto })
  voidStatement(
    @CurrentUser() admin: AuthenticatedUser,
    @Param('partnerId', ParseUUIDPipe) partnerId: string,
    @Param('statementId', ParseUUIDPipe) statementId: string,
    @Body() body: VoidPartnerSettlementStatementDto,
    @Req() req: Request,
  ) {
    return this.statementsService.voidStatement(
      admin.userId,
      partnerId,
      statementId,
      body,
      resolveClientIp(req),
    );
  }

  // ── 입금 ──────────────────────────────────────────────

  @Get('settlement-deposits')
  @ApiOperation({ summary: '정산 입금 목록 (입금 시각 최신순)' })
  listDeposits(
    @Param('partnerId', ParseUUIDPipe) partnerId: string,
    @Query() query: SearchPartnerSettlementDepositsDto,
  ) {
    return this.depositsService.list(partnerId, query);
  }

  @Post('settlement-deposits')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiOperation({
    summary:
      '입금 등록 (관리자 확인 후) + 선택 배분 · 같은 키 재요청은 같은 결과',
  })
  @ApiCreatedResponse({ type: PartnerSettlementDepositDetailResponseDto })
  recordDeposit(
    @CurrentUser() admin: AuthenticatedUser,
    @Param('partnerId', ParseUUIDPipe) partnerId: string,
    @Body() body: RecordPartnerSettlementDepositDto,
    @Req() req: Request,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.depositsService.record(
      { userId: admin.userId, ipAddress: resolveClientIp(req) },
      partnerId,
      body,
      idempotencyKey,
    );
  }

  @Get('settlement-deposits/:depositId')
  @ApiOperation({ summary: '입금 상세 (증빙 · 배분 · 이력)' })
  @ApiOkResponse({ type: PartnerSettlementDepositDetailResponseDto })
  getDeposit(
    @Param('partnerId', ParseUUIDPipe) partnerId: string,
    @Param('depositId', ParseUUIDPipe) depositId: string,
  ) {
    return this.depositsService.getDetail(partnerId, depositId);
  }

  @Post('settlement-deposits/:depositId/allocations')
  @HttpCode(200)
  @ApiOperation({ summary: '입금 → 정산서 배분 (입금·정산서 잔액 안에서)' })
  @ApiOkResponse({ type: PartnerSettlementDepositDetailResponseDto })
  allocate(
    @CurrentUser() admin: AuthenticatedUser,
    @Param('partnerId', ParseUUIDPipe) partnerId: string,
    @Param('depositId', ParseUUIDPipe) depositId: string,
    @Body() body: AllocatePartnerSettlementDepositDto,
    @Req() req: Request,
  ) {
    return this.depositsService.allocate(
      { userId: admin.userId, ipAddress: resolveClientIp(req) },
      partnerId,
      depositId,
      body,
    );
  }

  @Post('settlement-deposits/:depositId/files')
  @ApiOperation({ summary: '입금 증빙 첨부 (이미지·PDF, 여러 개)' })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        files: { type: 'array', items: { type: 'string', format: 'binary' } },
      },
    },
  })
  @ApiCreatedResponse({ type: PartnerSettlementDepositDetailResponseDto })
  @UseInterceptors(
    FilesInterceptor('files', SETTLEMENT_EVIDENCE_MAX_FILES_PER_REQUEST, {
      storage: memoryStorage(),
      limits: { fileSize: SETTLEMENT_EVIDENCE_MAX_BYTES },
    }),
  )
  attachFiles(
    @CurrentUser() admin: AuthenticatedUser,
    @Param('partnerId', ParseUUIDPipe) partnerId: string,
    @Param('depositId', ParseUUIDPipe) depositId: string,
    @UploadedFiles() files: Express.Multer.File[],
    @Req() req: Request,
  ) {
    return this.depositsService.attachFiles(
      { userId: admin.userId, ipAddress: resolveClientIp(req) },
      partnerId,
      depositId,
      files,
    );
  }

  @Get('settlement-deposits/:depositId/files/:fileId')
  @Header('Cache-Control', 'private, no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  @ApiOperation({
    summary:
      '입금 증빙 내려받기 (비공개 — 관리자 인증 필요 · 열람은 감사 로그에 남음)',
  })
  @ApiProduces('image/jpeg', 'image/png', 'image/webp', 'application/pdf')
  @ApiOkResponse({ schema: { type: 'string', format: 'binary' } })
  async downloadFile(
    @CurrentUser() admin: AuthenticatedUser,
    @Param('partnerId', ParseUUIDPipe) partnerId: string,
    @Param('depositId', ParseUUIDPipe) depositId: string,
    @Param('fileId', ParseUUIDPipe) fileId: string,
    @Req() req: Request,
  ): Promise<StreamableFile> {
    const file = await this.depositsService.openFile(
      partnerId,
      depositId,
      fileId,
      { userId: admin.userId, ipAddress: resolveClientIp(req) },
    );
    return new StreamableFile(file.stream, {
      type: file.mimeType,
      length: file.sizeBytes,
      disposition: inlineContentDisposition(file.originalName),
    });
  }

  @Post('settlement-deposits/:depositId/cancel')
  @HttpCode(200)
  @Roles(UserRole.SYS_ADMIN)
  @ApiOperation({
    summary:
      '입금 확인 취소 (SYS_ADMIN · 시스템 기록만, 배분도 함께 취소 · 자금 반환과 별개)',
  })
  @ApiOkResponse({ type: PartnerSettlementDepositDetailResponseDto })
  cancelDeposit(
    @CurrentUser() admin: AuthenticatedUser,
    @Param('partnerId', ParseUUIDPipe) partnerId: string,
    @Param('depositId', ParseUUIDPipe) depositId: string,
    @Body() body: CancelPartnerSettlementDto,
    @Req() req: Request,
  ) {
    return this.depositsService.cancelDeposit(
      { userId: admin.userId, ipAddress: resolveClientIp(req) },
      partnerId,
      depositId,
      body,
    );
  }

  @Post('settlement-deposits/:depositId/refunds')
  @HttpCode(200)
  @Roles(UserRole.SYS_ADMIN)
  @ApiOperation({
    summary: '실제 자금 반환 기록 (SYS_ADMIN · 미배분 금액 안에서)',
  })
  @ApiOkResponse({ type: PartnerSettlementDepositDetailResponseDto })
  recordRefund(
    @CurrentUser() admin: AuthenticatedUser,
    @Param('partnerId', ParseUUIDPipe) partnerId: string,
    @Param('depositId', ParseUUIDPipe) depositId: string,
    @Body() body: RecordPartnerSettlementRefundDto,
    @Req() req: Request,
  ) {
    return this.depositsService.recordRefund(
      { userId: admin.userId, ipAddress: resolveClientIp(req) },
      partnerId,
      depositId,
      body,
    );
  }

  @Post('settlement-allocations/:allocationId/cancel')
  @HttpCode(200)
  @Roles(UserRole.SYS_ADMIN)
  @ApiOperation({
    summary: '배분 취소 = 정산 완료 취소 (SYS_ADMIN · 정산서 재계산)',
  })
  @ApiOkResponse({ type: PartnerSettlementAllocationResponseDto })
  cancelAllocation(
    @CurrentUser() admin: AuthenticatedUser,
    @Param('partnerId', ParseUUIDPipe) partnerId: string,
    @Param('allocationId', ParseUUIDPipe) allocationId: string,
    @Body() body: CancelPartnerSettlementDto,
    @Req() req: Request,
  ) {
    return this.depositsService.cancelAllocation(
      { userId: admin.userId, ipAddress: resolveClientIp(req) },
      partnerId,
      allocationId,
      body,
    );
  }
}
