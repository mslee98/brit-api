import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { Request } from 'express';

import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import type { AuthenticatedUser } from '../../common/types/authenticated-user';
import { resolveClientIp } from '../../common/utils/client-ip.util';
import { ActiveAdminGuard } from '../admins/guards/active-admin.guard';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { UserRole } from '../users/domain/enums/user-role.enum';
import { AssignPartnerMemberDto } from './dto/assign-partner-member.dto';
import { CreatePartnerClientDto } from './dto/create-partner-client.dto';
import { CreatePartnerDto } from './dto/create-partner.dto';
import { CreatePartnerFeePolicyDto } from './dto/create-partner-fee-policy.dto';
import { AdminUserPartnerLinkDto } from './dto/admin-user-partner-link.dto';
import {
  CreatePartnerAssetDto,
  CreateUserPartnerLinkDto,
} from './dto/partner-exchange-request.dto';
import { PartnerClientActionDto } from './dto/partner-client-action.dto';
import { PartnerFeePolicyActionDto } from './dto/partner-fee-policy-action.dto';
import { PartnerStatusActionDto } from './dto/partner-status-action.dto';
import { RemovePartnerMemberDto } from './dto/remove-partner-member.dto';
import { SearchAdminPartnersDto } from './dto/search-admin-partners.dto';
import { UpdatePartnerClientDto } from './dto/update-partner-client.dto';
import { UpdatePartnerDto } from './dto/update-partner.dto';
import { UpdatePartnerMemberDto } from './dto/update-partner-member.dto';
import { UpdatePartnerCreditLimitDto } from './dto/partner-wallet.dto';
import { SearchPartnerExchangesDto } from './dto/search-partner-exchanges.dto';
import { SearchPartnerFeeAccrualsDto } from './dto/search-partner-fee-accruals.dto';
import { PartnerClientsService } from './partner-clients.service';
import { PartnerExchangeService } from './partner-exchange.service';
import { PartnerFeePoliciesService } from './partner-fee-policies.service';
import { PartnerMembersService } from './partner-members.service';
import {
  CreatePartnerExchangeOpsNoteDto,
  PartnerWebhookRetryResponseDto,
  SearchReconciliationsDto,
} from './dto/partner-reconciliation.dto';
import {
  PartnerClientUpdatedResponseDto,
  PartnerClientInFlightResponseDto,
  PartnerWebhookTestResponseDto,
} from './dto/partner-client-response.dto';
import { PartnerReconActionDto } from './dto/partner-recon-action.dto';
import { PartnerPortalService } from './partner-portal.service';
import { PartnerReconciliationService } from './partner-reconciliation.service';
import { PartnerWalletsService } from './partner-wallets.service';
import { PartnersService } from './partners.service';

@ApiTags('admin-partners')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard, ActiveAdminGuard)
@Roles(UserRole.ADMIN, UserRole.SYS_ADMIN)
@Controller('admin/partners')
export class AdminPartnersController {
  constructor(
    private readonly partnersService: PartnersService,
    private readonly partnerMembersService: PartnerMembersService,
    private readonly partnerClientsService: PartnerClientsService,
    private readonly partnerFeePoliciesService: PartnerFeePoliciesService,
    private readonly partnerExchangeService: PartnerExchangeService,
    private readonly partnerReconciliationService: PartnerReconciliationService,
    private readonly partnerPortalService: PartnerPortalService,
    private readonly partnerWalletsService: PartnerWalletsService,
  ) {}

  @Get()
  @ApiOperation({ summary: '업체 목록' })
  search(@Query() query: SearchAdminPartnersDto) {
    return this.partnersService.searchAdmin(query);
  }

  @Get('reconciliations')
  @ApiOperation({ summary: 'B4-6 운영 대사 큐' })
  listReconciliations(@Query() query: SearchReconciliationsDto) {
    return this.partnerReconciliationService.listQueue(query);
  }

  @Get('reconciliations/metrics')
  @ApiOperation({ summary: 'B4-6 운영 대사 지표' })
  getReconciliationMetrics() {
    return this.partnerReconciliationService.getMetrics();
  }

  @Post()
  @HttpCode(201)
  @ApiOperation({ summary: '업체 등록 (즉시 ACTIVE)' })
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: CreatePartnerDto,
    @Req() req: Request,
  ) {
    return this.partnersService.createPartner(
      user.userId,
      body,
      resolveClientIp(req),
    );
  }

  @Get(':partnerId')
  @ApiOperation({ summary: '업체 상세' })
  getDetail(@Param('partnerId', ParseUUIDPipe) partnerId: string) {
    return this.partnersService.findAdminDetail(partnerId);
  }

  @Get(':partnerId/dashboard')
  @ApiOperation({
    summary: '업체 운영 요약 (수수료·오늘 전환)',
  })
  getDashboard(@Param('partnerId', ParseUUIDPipe) partnerId: string) {
    return this.partnerPortalService.getDashboard(partnerId);
  }

  @Get(':partnerId/wallet')
  @ApiOperation({ summary: '업체 Coin 잔액·마이너스 한도' })
  getWallet(@Param('partnerId', ParseUUIDPipe) partnerId: string) {
    return this.partnerWalletsService.getWallet(partnerId);
  }

  @Patch(':partnerId/wallet/credit-limit')
  @ApiOperation({
    summary: '업체 마이너스 한도 변경 (REDEEM 후 잔액 >= -creditLimit)',
  })
  updateCreditLimit(
    @CurrentUser() user: AuthenticatedUser,
    @Param('partnerId', ParseUUIDPipe) partnerId: string,
    @Body() body: UpdatePartnerCreditLimitDto,
    @Req() req: Request,
  ) {
    return this.partnerWalletsService.updateCreditLimit(
      user.userId,
      partnerId,
      body,
      resolveClientIp(req),
    );
  }

  @Patch(':partnerId')
  @ApiOperation({ summary: '업체 정보 수정 (code 변경 불가)' })
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('partnerId', ParseUUIDPipe) partnerId: string,
    @Body() body: UpdatePartnerDto,
    @Req() req: Request,
  ) {
    return this.partnersService.updatePartner(
      user.userId,
      partnerId,
      body,
      resolveClientIp(req),
    );
  }

  @Post(':partnerId/suspend')
  @HttpCode(204)
  @ApiOperation({ summary: '업체 중지' })
  async suspend(
    @CurrentUser() user: AuthenticatedUser,
    @Param('partnerId', ParseUUIDPipe) partnerId: string,
    @Body() body: PartnerStatusActionDto,
    @Req() req: Request,
  ): Promise<void> {
    await this.partnersService.suspendPartner(
      user.userId,
      partnerId,
      body.reason,
      resolveClientIp(req),
    );
  }

  @Post(':partnerId/resume')
  @HttpCode(204)
  @ApiOperation({ summary: '업체 재개 (SUSPENDED → ACTIVE)' })
  async resume(
    @CurrentUser() user: AuthenticatedUser,
    @Param('partnerId', ParseUUIDPipe) partnerId: string,
    @Body() body: PartnerStatusActionDto,
    @Req() req: Request,
  ): Promise<void> {
    await this.partnersService.resumePartner(
      user.userId,
      partnerId,
      body.reason,
      resolveClientIp(req),
    );
  }

  @Post(':partnerId/terminate')
  @HttpCode(204)
  @ApiOperation({ summary: '업체 종료' })
  async terminate(
    @CurrentUser() user: AuthenticatedUser,
    @Param('partnerId', ParseUUIDPipe) partnerId: string,
    @Body() body: PartnerStatusActionDto,
    @Req() req: Request,
  ): Promise<void> {
    await this.partnersService.terminatePartner(
      user.userId,
      partnerId,
      body.reason,
      resolveClientIp(req),
    );
  }

  @Get(':partnerId/members')
  @ApiOperation({ summary: '업체 담당자 목록' })
  listMembers(@Param('partnerId', ParseUUIDPipe) partnerId: string) {
    return this.partnerMembersService.listMembers(partnerId);
  }

  @Post(':partnerId/members')
  @HttpCode(201)
  @ApiOperation({ summary: '업체 담당자 신규 연결' })
  assignMember(
    @CurrentUser() user: AuthenticatedUser,
    @Param('partnerId', ParseUUIDPipe) partnerId: string,
    @Body() body: AssignPartnerMemberDto,
    @Req() req: Request,
  ) {
    return this.partnerMembersService.assignMember(
      user.userId,
      partnerId,
      body,
      resolveClientIp(req),
    );
  }

  @Post(':partnerId/members/reassign')
  @HttpCode(201)
  @ApiOperation({ summary: '업체 담당자 재배정 (타 업체 → 이 업체)' })
  reassignMember(
    @CurrentUser() user: AuthenticatedUser,
    @Param('partnerId', ParseUUIDPipe) partnerId: string,
    @Body() body: AssignPartnerMemberDto,
    @Req() req: Request,
  ) {
    return this.partnerMembersService.reassignMember(
      user.userId,
      partnerId,
      body,
      resolveClientIp(req),
    );
  }

  @Patch(':partnerId/members/:memberId')
  @ApiOperation({ summary: '업체 담당자 역할 변경' })
  updateMember(
    @CurrentUser() user: AuthenticatedUser,
    @Param('partnerId', ParseUUIDPipe) partnerId: string,
    @Param('memberId', ParseUUIDPipe) memberId: string,
    @Body() body: UpdatePartnerMemberDto,
    @Req() req: Request,
  ) {
    return this.partnerMembersService.updateMemberRole(
      user.userId,
      partnerId,
      memberId,
      body,
      resolveClientIp(req),
    );
  }

  @Post(':partnerId/members/:memberId/remove')
  @HttpCode(204)
  @ApiOperation({ summary: '업체 담당자 해제' })
  async removeMember(
    @CurrentUser() user: AuthenticatedUser,
    @Param('partnerId', ParseUUIDPipe) partnerId: string,
    @Param('memberId', ParseUUIDPipe) memberId: string,
    @Body() body: RemovePartnerMemberDto,
    @Req() req: Request,
  ): Promise<void> {
    await this.partnerMembersService.removeMember(
      user.userId,
      partnerId,
      memberId,
      body.reason,
      resolveClientIp(req),
    );
  }

  @Post(':partnerId/assets')
  @HttpCode(201)
  @ApiOperation({ summary: '업체 자산(포인트) 등록' })
  createAsset(
    @Param('partnerId', ParseUUIDPipe) partnerId: string,
    @Body() body: CreatePartnerAssetDto,
  ) {
    return this.partnerExchangeService.createAsset(partnerId, body);
  }

  @Get(':partnerId/exchanges')
  @ApiOperation({ summary: '업체 전환(CHARGE/REDEEM) 목록' })
  listExchanges(
    @Param('partnerId', ParseUUIDPipe) partnerId: string,
    @Query() query: SearchPartnerExchangesDto,
  ) {
    return this.partnerPortalService.listExchanges(partnerId, query);
  }

  @Get(':partnerId/fee-accruals')
  @ApiOperation({
    summary: '업체 수수료 발생 내역 (읽기 전용, 포털과 같은 조회 조건)',
  })
  listFeeAccruals(
    @Param('partnerId', ParseUUIDPipe) partnerId: string,
    @Query() query: SearchPartnerFeeAccrualsDto,
  ) {
    return this.partnerPortalService.listFeeAccruals(partnerId, query);
  }

  @Get(':partnerId/user-links')
  @ApiOperation({
    summary: '업체 ↔ 최종 사용자 연결 목록 (ACTIVE+UNLINKED)',
  })
  @ApiOkResponse({ type: [AdminUserPartnerLinkDto] })
  listUserLinks(@Param('partnerId', ParseUUIDPipe) partnerId: string) {
    return this.partnerExchangeService.listLinksForAdminByPartner(partnerId);
  }

  @Post(':partnerId/user-links')
  @HttpCode(201)
  @ApiOperation({ summary: '최종 사용자 ↔ 업체 회원 키 연결' })
  createUserLink(
    @Param('partnerId', ParseUUIDPipe) partnerId: string,
    @Body() body: CreateUserPartnerLinkDto,
  ) {
    return this.partnerExchangeService.linkUser(partnerId, body);
  }

  @Post(':partnerId/user-links/:linkId/unlink')
  @HttpCode(200)
  @ApiOperation({ summary: '최종 사용자 ↔ 업체 연결 해제 (이력 보존)' })
  unlinkUserLink(
    @Param('partnerId', ParseUUIDPipe) partnerId: string,
    @Param('linkId', ParseUUIDPipe) linkId: string,
  ) {
    return this.partnerExchangeService.unlinkUser(partnerId, linkId);
  }

  @Get(':partnerId/fee-policies')
  @ApiOperation({ summary: '업체 수수료 정책 목록' })
  listFeePolicies(@Param('partnerId', ParseUUIDPipe) partnerId: string) {
    return this.partnerFeePoliciesService.listForPartner(partnerId);
  }

  @Post(':partnerId/fee-policies')
  @HttpCode(201)
  @ApiOperation({ summary: '업체 수수료 정책 등록' })
  createFeePolicy(
    @CurrentUser() user: AuthenticatedUser,
    @Param('partnerId', ParseUUIDPipe) partnerId: string,
    @Body() body: CreatePartnerFeePolicyDto,
    @Req() req: Request,
  ) {
    return this.partnerFeePoliciesService.create(
      user.userId,
      partnerId,
      body,
      resolveClientIp(req),
    );
  }

  @Post(':partnerId/fee-policies/:policyId/deactivate')
  @ApiOperation({ summary: '업체 수수료 정책 비활성' })
  deactivateFeePolicy(
    @CurrentUser() user: AuthenticatedUser,
    @Param('partnerId', ParseUUIDPipe) partnerId: string,
    @Param('policyId', ParseUUIDPipe) policyId: string,
    @Body() body: PartnerFeePolicyActionDto,
    @Req() req: Request,
  ) {
    return this.partnerFeePoliciesService.deactivate(
      user.userId,
      partnerId,
      policyId,
      body.reason,
      resolveClientIp(req),
    );
  }

  @Get(':partnerId/clients')
  @ApiOperation({ summary: '업체 Client 목록' })
  listClients(@Param('partnerId', ParseUUIDPipe) partnerId: string) {
    return this.partnerClientsService.listClients(partnerId);
  }

  @Post(':partnerId/clients')
  @HttpCode(201)
  @ApiOperation({
    summary: '업체 Client 발급 (SERVER면 API Secret 원문을 한 번만 반환)',
  })
  createClient(
    @CurrentUser() user: AuthenticatedUser,
    @Param('partnerId', ParseUUIDPipe) partnerId: string,
    @Body() body: CreatePartnerClientDto,
    @Req() req: Request,
  ) {
    return this.partnerClientsService.createClient(
      user.userId,
      partnerId,
      body,
      resolveClientIp(req),
    );
  }

  @Get(':partnerId/clients/:partnerClientId')
  @ApiOperation({ summary: '업체 Client 상세' })
  getClient(
    @Param('partnerId', ParseUUIDPipe) partnerId: string,
    @Param('partnerClientId', ParseUUIDPipe) partnerClientId: string,
  ) {
    return this.partnerClientsService.getClient(partnerId, partnerClientId);
  }

  @Get(':partnerId/exchanges/:exchangeId/recon')
  @ApiOperation({ summary: 'B4-6 Exchange 대사 상세' })
  getExchangeRecon(
    @Param('partnerId', ParseUUIDPipe) partnerId: string,
    @Param('exchangeId', ParseUUIDPipe) exchangeId: string,
  ) {
    return this.partnerReconciliationService.getDetail(partnerId, exchangeId);
  }

  @Post(':partnerId/exchanges/:exchangeId/sync-partner-result')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'B4-6 수동 STATUS 재조회 — 최종이면 settle까지 (partner 검증·감사)',
  })
  syncPartnerResult(
    @CurrentUser() user: AuthenticatedUser,
    @Param('partnerId', ParseUUIDPipe) partnerId: string,
    @Param('exchangeId', ParseUUIDPipe) exchangeId: string,
    @Req() req: Request,
    @Body() body?: PartnerReconActionDto,
  ) {
    return this.partnerReconciliationService.sync(
      user.userId,
      partnerId,
      exchangeId,
      resolveClientIp(req),
      body?.reason ?? null,
    );
  }

  @Post(':partnerId/exchanges/:exchangeId/settle')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'B4-6 외부 확정 결과 반영 — SUCCEEDED/FAILED만 (증거 없는 강제 확정 금지)',
  })
  settleExchange(
    @CurrentUser() user: AuthenticatedUser,
    @Param('partnerId', ParseUUIDPipe) partnerId: string,
    @Param('exchangeId', ParseUUIDPipe) exchangeId: string,
    @Req() req: Request,
    @Body() body?: PartnerReconActionDto,
  ) {
    return this.partnerReconciliationService.settle(
      user.userId,
      partnerId,
      exchangeId,
      resolveClientIp(req),
      body?.reason ?? null,
    );
  }

  @Post(':partnerId/exchanges/:exchangeId/ops-notes')
  @HttpCode(201)
  @ApiOperation({ summary: 'B4-6 운영 대사 메모' })
  addOpsNote(
    @CurrentUser() user: AuthenticatedUser,
    @Param('partnerId', ParseUUIDPipe) partnerId: string,
    @Param('exchangeId', ParseUUIDPipe) exchangeId: string,
    @Body() body: CreatePartnerExchangeOpsNoteDto,
    @Req() req: Request,
  ) {
    return this.partnerReconciliationService.addNote(
      user.userId,
      partnerId,
      exchangeId,
      body,
      resolveClientIp(req),
    );
  }

  @Post(':partnerId/webhook-deliveries/:deliveryId/retry')
  @HttpCode(200)
  @ApiOperation({
    summary: 'B4-6 Webhook Delivery 재전송 (원장 불변)',
    description:
      'Client의 현재 Webhook URL로 목적지를 갱신해 다시 보낸다. Webhook URL이 없으면 PARTNER_WEBHOOK_URL_NOT_CONFIGURED.',
  })
  @ApiOkResponse({ type: PartnerWebhookRetryResponseDto })
  retryWebhookDelivery(
    @CurrentUser() user: AuthenticatedUser,
    @Param('partnerId', ParseUUIDPipe) partnerId: string,
    @Param('deliveryId', ParseUUIDPipe) deliveryId: string,
    @Req() req: Request,
    @Body() body?: PartnerReconActionDto,
  ) {
    return this.partnerReconciliationService.retryWebhookDelivery(
      user.userId,
      partnerId,
      deliveryId,
      resolveClientIp(req),
      body?.reason ?? null,
    );
  }

  @Patch(':partnerId/clients/:partnerClientId')
  @ApiOperation({
    summary:
      '업체 Client 수정 (name·webhook·processingModel·operationsBaseUrl·scopes·origins)',
    description:
      'Webhook URL이 바뀌면 대기 중 Delivery를 새 URL로 옮기고, 지우면 대기 건을 SKIPPED로 멈춘다. changeSummary에 바뀐 필드·이관 건수·후속 안내가 담긴다.',
  })
  @ApiOkResponse({ type: PartnerClientUpdatedResponseDto })
  updateClient(
    @CurrentUser() user: AuthenticatedUser,
    @Param('partnerId', ParseUUIDPipe) partnerId: string,
    @Param('partnerClientId', ParseUUIDPipe) partnerClientId: string,
    @Body() body: UpdatePartnerClientDto,
    @Req() req: Request,
  ) {
    return this.partnerClientsService.updateClient(
      user.userId,
      partnerId,
      partnerClientId,
      body,
      resolveClientIp(req),
    );
  }

  @Get(':partnerId/clients/:partnerClientId/in-flight')
  @ApiOperation({
    summary: '연동 주소 전환 전 점검 (진행 중 거래 수)',
    description:
      'Operations·Webhook 주소를 바꾸기 전에 이 Client로 끝나지 않은 Exchange·결제 Intent·Webhook 수를 센다. readyToSwitchOperations가 true일 때 Operations 주소를 바꾼다.',
  })
  @ApiOkResponse({ type: PartnerClientInFlightResponseDto })
  getClientInFlight(
    @Param('partnerId', ParseUUIDPipe) partnerId: string,
    @Param('partnerClientId', ParseUUIDPipe) partnerClientId: string,
  ) {
    return this.partnerClientsService.getClientInFlight(
      partnerId,
      partnerClientId,
    );
  }

  @Post(':partnerId/clients/:partnerClientId/webhook-test')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Webhook 테스트 전송 (진단용 · 원장 불변)',
    description:
      '서명한 WEBHOOK_TEST 이벤트를 현재 Webhook URL로 한 번 보낸다. 도메인 이전 직후 수신 여부를 확인할 때 쓴다.',
  })
  @ApiOkResponse({ type: PartnerWebhookTestResponseDto })
  testWebhook(
    @Param('partnerId', ParseUUIDPipe) partnerId: string,
    @Param('partnerClientId', ParseUUIDPipe) partnerClientId: string,
  ) {
    return this.partnerClientsService.sendTestWebhook(
      partnerId,
      partnerClientId,
    );
  }

  @Post(':partnerId/clients/:partnerClientId/rotate-secret')
  @HttpCode(201)
  @ApiOperation({ summary: 'API Secret 회전 (원문 한 번만 반환)' })
  rotateSecret(
    @CurrentUser() user: AuthenticatedUser,
    @Param('partnerId', ParseUUIDPipe) partnerId: string,
    @Param('partnerClientId', ParseUUIDPipe) partnerClientId: string,
    @Body() body: PartnerClientActionDto,
    @Req() req: Request,
  ) {
    return this.partnerClientsService.rotateApiSecret(
      user.userId,
      partnerId,
      partnerClientId,
      body.reason,
      resolveClientIp(req),
    );
  }

  @Post(':partnerId/clients/:partnerClientId/rotate-webhook-secret')
  @HttpCode(201)
  @ApiOperation({ summary: 'Webhook Secret 회전 (원문 한 번만 반환)' })
  rotateWebhookSecret(
    @CurrentUser() user: AuthenticatedUser,
    @Param('partnerId', ParseUUIDPipe) partnerId: string,
    @Param('partnerClientId', ParseUUIDPipe) partnerClientId: string,
    @Body() body: PartnerClientActionDto,
    @Req() req: Request,
  ) {
    return this.partnerClientsService.rotateWebhookSecret(
      user.userId,
      partnerId,
      partnerClientId,
      body.reason,
      resolveClientIp(req),
    );
  }

  @Post(':partnerId/clients/:partnerClientId/revoke')
  @HttpCode(204)
  @ApiOperation({ summary: '업체 Client 폐기' })
  async revokeClient(
    @CurrentUser() user: AuthenticatedUser,
    @Param('partnerId', ParseUUIDPipe) partnerId: string,
    @Param('partnerClientId', ParseUUIDPipe) partnerClientId: string,
    @Body() body: PartnerClientActionDto,
    @Req() req: Request,
  ): Promise<void> {
    await this.partnerClientsService.revokeClient(
      user.userId,
      partnerId,
      partnerClientId,
      body.reason,
      resolveClientIp(req),
    );
  }
}
