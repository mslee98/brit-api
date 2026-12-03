import {
  Body,
  Controller,
  Get,
  HttpCode,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';

import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../../common/types/authenticated-user';
import { AuthService } from './auth.service';
import { ChangePasswordDto } from './dto/change-password.dto';
import { ChangeTransactionPinDto } from './dto/change-transaction-pin.dto';
import { CheckAccountNumberDto } from './dto/check-account-number.dto';
import { CheckLoginIdDto } from './dto/check-login-id.dto';
import { CheckNicknameDto } from './dto/check-nickname.dto';
import { CheckPhoneDto } from './dto/check-phone.dto';
import { CheckResidentNumberDto } from './dto/check-resident-number.dto';
import { FindLoginIdDto } from './dto/find-login-id.dto';
import { LoginDto } from './dto/login.dto';
import { RecoverAccountDto } from './dto/recover-account.dto';
import { RefreshTokenDto } from './dto/refresh-token.dto';
import { RegisterDto } from './dto/register.dto';
import { ResetTransactionPinDto } from './dto/reset-transaction-pin.dto';
import { UpdateRegistrationDto } from './dto/update-registration.dto';
import { VerifyRecoveryPinDto } from './dto/verify-recovery-pin.dto';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { extractClientIp, extractUserAgent } from './utils/request-client-meta';

@ApiTags('auth')
/**
 * Auth HTTP 진입점.
 *
 * 가입 전 체크: login-id/check, nickname/check, phone/check,
 *   resident-number/check, account-number/check · find-login-id
 * 가입: register (201, 토큰 없음) — 계좌·본인 외부인증 없음
 * 이후: login → refresh → logout(Bearer) · password / pin · pin/reset(Bearer)
 */
@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('login-id/check')
  @HttpCode(200)
  @ApiOperation({ summary: '로그인 ID 사용 가능 여부' })
  checkLoginId(@Body() body: CheckLoginIdDto) {
    return this.authService.checkLoginId(body);
  }

  @Post('nickname/check')
  @HttpCode(200)
  @ApiOperation({ summary: '닉네임 사용 가능 여부' })
  checkNickname(@Body() body: CheckNicknameDto) {
    return this.authService.checkNickname(body);
  }

  @Post('phone/check')
  @HttpCode(200)
  @ApiOperation({ summary: '휴대폰 번호 사용 가능 여부' })
  checkPhone(@Body() body: CheckPhoneDto) {
    return this.authService.checkPhone(body);
  }

  @Post('resident-number/check')
  @HttpCode(200)
  @ApiOperation({ summary: '주민등록번호 사용 가능 여부' })
  checkResidentNumber(@Body() body: CheckResidentNumberDto) {
    return this.authService.checkResidentNumber(body);
  }

  @Post('account-number/check')
  @HttpCode(200)
  @ApiOperation({ summary: '계좌번호 사용 가능 여부' })
  checkAccountNumber(@Body() body: CheckAccountNumberDto) {
    return this.authService.checkAccountNumber(body);
  }

  @Post('find-login-id')
  @HttpCode(200)
  @ApiOperation({ summary: '아이디 찾기 (마스킹된 loginId만)' })
  findLoginId(@Body() body: FindLoginIdDto) {
    return this.authService.findLoginId(body);
  }

  @Post('recovery/verify-identity')
  @HttpCode(200)
  @ApiOperation({ summary: '비밀번호 재설정 — 신원 확인' })
  verifyRecoveryIdentity(@Body() body: FindLoginIdDto) {
    return this.authService.verifyRecoveryIdentity(body);
  }

  @Post('recovery/verify-pin')
  @HttpCode(200)
  @ApiOperation({ summary: '비밀번호 재설정 — 거래 PIN 확인' })
  verifyRecoveryPin(@Body() body: VerifyRecoveryPinDto) {
    return this.authService.verifyRecoveryPin(body);
  }

  @Post('recovery')
  @HttpCode(200)
  @ApiOperation({ summary: '비밀번호 재설정 완료' })
  recoverAccount(@Body() body: RecoverAccountDto) {
    return this.authService.recoverAccount(body);
  }

  @Post('register')
  @HttpCode(201)
  @ApiOperation({ summary: '회원가입 (승인 대기, 토큰 미발급)' })
  register(@Body() body: RegisterDto) {
    return this.authService.register(body);
  }

  @Post('login')
  @HttpCode(200)
  @ApiOperation({ summary: '로그인' })
  login(@Body() body: LoginDto, @Req() req: Request) {
    return this.authService.login(body, {
      ipAddress: extractClientIp(req),
      userAgent: extractUserAgent(req),
      deviceName: body.deviceName?.trim() || null,
    });
  }

  @Post('refresh')
  @HttpCode(200)
  @ApiOperation({ summary: 'Access/Refresh 토큰 갱신' })
  refresh(@Body() body: RefreshTokenDto) {
    return this.authService.refresh(body);
  }

  @Post('logout')
  @HttpCode(204)
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: '로그아웃 (현재 세션 revoke)' })
  async logout(@CurrentUser() user: AuthenticatedUser): Promise<void> {
    await this.authService.logout(user.sessionId);
  }

  @Post('logout-all')
  @HttpCode(204)
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: '로그아웃 (전체 세션 revoke)' })
  async logoutAll(@CurrentUser() user: AuthenticatedUser): Promise<void> {
    await this.authService.logoutAll(user.userId);
  }

  @Post('password')
  @HttpCode(200)
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: '로그인 비밀번호 변경 (다른 기기 세션 종료)' })
  changePassword(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: ChangePasswordDto,
  ) {
    return this.authService.changePassword(user.userId, user.sessionId, body);
  }

  @Post('pin')
  @HttpCode(200)
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: '거래 PIN 변경 (현재 PIN 확인)' })
  changeTransactionPin(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: ChangeTransactionPinDto,
  ) {
    return this.authService.changeTransactionPin(user.userId, body);
  }

  @Post('pin/reset/verify-identity')
  @HttpCode(200)
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: '거래 PIN 분실 재설정 — 신원 확인 (세션 유저 일치)',
  })
  verifyPinResetIdentity(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: FindLoginIdDto,
  ) {
    return this.authService.verifyPinResetIdentity(user.userId, body);
  }

  @Post('pin/reset')
  @HttpCode(200)
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: '거래 PIN 분실 재설정 완료 (신원 재검증 + 새 PIN)' })
  resetTransactionPin(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: ResetTransactionPinDto,
  ) {
    return this.authService.resetTransactionPin(user.userId, body);
  }

  @Get('me')
  @HttpCode(200)
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: '내 정보 및 진입 상태' })
  me(@CurrentUser() user: AuthenticatedUser) {
    return this.authService.getMe(user.userId);
  }

  @Get('registration-status')
  @HttpCode(200)
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: '가입 심사 상태 조회' })
  registrationStatus(@CurrentUser() user: AuthenticatedUser) {
    return this.authService.getRegistrationStatus(user.userId);
  }

  @Patch('registration')
  @HttpCode(200)
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: '가입 정보 수정/재제출' })
  updateRegistration(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: UpdateRegistrationDto,
  ) {
    return this.authService.updateRegistration(user.userId, body);
  }
}
