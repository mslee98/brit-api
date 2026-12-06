import { Inject, Injectable, forwardRef } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { InjectRepository } from '@nestjs/typeorm';
import {
  DataSource,
  EntityManager,
  QueryFailedError,
  Repository,
} from 'typeorm';

import {
  decryptAccountNumber,
  encryptAccountNumber,
  hashAccountNumber,
  maskAccountNumber,
} from '../../common/utils/account-crypto.util';
import {
  hashSecret,
  hashTransactionPin,
  verifySecret,
} from '../../common/utils/password.util';
import { toPhoneE164 } from '../../common/utils/phone-e164.util';
import {
  generateRefreshToken,
  hashRefreshToken,
} from '../../common/utils/refresh-token.util';
import { parseResidentRegistrationNumber } from '../users/utils/rrn.util';
import { BanksService } from '../banks/banks.service';
import { NotificationService } from '../notifications/notification.service';
import { UserBankAccountStatus } from '../users/domain/enums/user-bank-account-status.enum';
import { ConsentType } from '../users/domain/enums/consent-type.enum';
import { UserRole } from '../users/domain/enums/user-role.enum';
import { UserStatus } from '../users/domain/enums/user-status.enum';
import { UserService } from '../users/user.service';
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
import { AuthDomainException } from './exceptions/auth.exceptions';
import { AuthClientType } from './domain/enums/auth-client-type.enum';
import { UserSessionStatus } from './domain/enums/user-session-status.enum';
import { UserSessionEntity } from './infrastructure/entities/user-session.entity';
import { maskLoginId } from './utils/mask-login-id.util';

const RESERVED_LOGIN_IDS = new Set([
  'admin',
  'root',
  'system',
  'brit',
  'support',
  'null',
  'undefined',
]);

const LOGIN_PASSWORD_MIN_LENGTH = 8;
const LOGIN_PASSWORD_MAX_LENGTH = 72;

/** FE `isValidLoginPassword`와 동일 — 영문·숫자 포함 8~72자 */
function isValidLoginPassword(password: string): boolean {
  if (
    password.length < LOGIN_PASSWORD_MIN_LENGTH ||
    password.length > LOGIN_PASSWORD_MAX_LENGTH
  ) {
    return false;
  }
  return /[a-zA-Z]/.test(password) && /\d/.test(password);
}

export type AuthTokenPair = {
  accessToken: string;
  refreshToken: string;
  expiresInSec: number;
  sessionId: string;
};

export type CreateSessionTokensOptions = {
  clientType: AuthClientType;
  accessExpiresSec?: number;
  refreshExpiresSec?: number;
  userAgent?: string | null;
  ipAddress?: string | null;
  deviceName?: string | null;
};

export type RotateSessionTokensOptions = {
  clientType: AuthClientType;
  role: UserRole | string;
  status: UserStatus;
  accessExpiresSec?: number;
  refreshExpiresSec?: number;
};

export type AuthTokensResponse = {
  user: {
    id: string;
    loginId: string;
    nickname: string | null;
    phoneE164: string;
  };
  tokens: {
    accessToken: string;
    refreshToken: string;
    expiresInSec: number;
  };
  nextAction: 'NONE' | 'WAIT_FOR_APPROVAL' | 'ACTION_REQUIRED';
};

export type RegisterResponse = {
  userId: string;
  status: UserStatus;
  nextAction: 'WAIT_FOR_APPROVAL';
};

/**
 * 인증·가입 유스케이스.
 *
 * 가입 정책 (ERD v3):
 * 1) POST /auth/register → 정보 제출, PENDING 사용자·계좌·지갑 생성 (토큰 미발급)
 * 2) 관리자가 신원·전화·계좌를 수동 확인 후 ACTIVE
 * 3) POST /auth/login → ACTIVE·PENDING·REJECTED 허용(SUSPENDED·WITHDRAWN 차단), 세션+JWT 발급.
 *    PENDING·REJECTED는 nextAction으로 승인 대기·재제출 화면에 가고 거래는 canTrade로 막힌다.
 *
 * 외부 본인인증·계좌 인증 API는 가입 경로에 두지 않는다.
 * 관련: UserService, users/utils/rrn.util, account-crypto.util
 */
@Injectable()
export class AuthService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly configService: ConfigService,
    private readonly jwtService: JwtService,
    @Inject(forwardRef(() => UserService))
    private readonly userService: UserService,
    private readonly banksService: BanksService,
    private readonly notificationService: NotificationService,
    @InjectRepository(UserSessionEntity)
    private readonly sessionRepository: Repository<UserSessionEntity>,
  ) {}

  async checkLoginId(dto: CheckLoginIdDto): Promise<{ available: boolean }> {
    const loginId = dto.loginId.toLowerCase();
    if (RESERVED_LOGIN_IDS.has(loginId)) {
      throw AuthDomainException.invalidLoginId();
    }
    const exists = await this.userService.existsByLoginId(loginId);
    return { available: !exists };
  }

  async checkNickname(dto: CheckNicknameDto): Promise<{ available: boolean }> {
    const nickname = dto.nickname.trim();
    const exists = await this.userService.existsByNickname(nickname);
    return { available: !exists };
  }

  async checkPhone(dto: CheckPhoneDto): Promise<{ available: boolean }> {
    let phoneE164: string;
    try {
      phoneE164 = toPhoneE164(dto.phone);
    } catch {
      throw AuthDomainException.invalidPhone();
    }
    const exists = await this.userService.existsByPhoneE164(phoneE164);
    return { available: !exists };
  }

  async checkResidentNumber(
    dto: CheckResidentNumberDto,
  ): Promise<{ available: boolean }> {
    let residentRegistrationNumber: string;
    try {
      ({ residentRegistrationNumber } = parseResidentRegistrationNumber(
        dto.residentRegistrationNumber,
      ));
    } catch {
      throw AuthDomainException.invalidRrn();
    }
    const exists = await this.userService.existsByResidentRegistrationNumber(
      residentRegistrationNumber,
    );
    return { available: !exists };
  }

  async checkAccountNumber(
    dto: CheckAccountNumberDto,
  ): Promise<{ available: boolean }> {
    const accountNumber = dto.bankAccountNumber.replace(/\D/g, '');
    if (accountNumber.length < 10) {
      throw AuthDomainException.invalidAccountNumber();
    }
    const identityPepper =
      this.configService.getOrThrow<string>('IDENTITY_PEPPER');
    const accountNumberHash = hashAccountNumber(accountNumber, identityPepper);
    const exists =
      await this.userService.existsByAccountNumberHash(accountNumberHash);
    return { available: !exists };
  }

  /**
   * 비로그인 아이디 찾기.
   * phone + name + birthDate 후보 → ACTIVE(또는 최근) 계좌 끝 4자리 확인.
   * 실패는 항상 LOGIN_ID_LOOKUP_FAILED (존재 여부 미노출).
   */
  async findLoginId(dto: FindLoginIdDto): Promise<{ loginIdMasked: string }> {
    const candidate = await this.resolveIdentityUser(dto, 'lookup');
    return { loginIdMasked: maskLoginId(candidate.loginId) };
  }

  /** 비밀번호 재설정 — verify 단계. 신원만 확인 */
  async verifyRecoveryIdentity(
    dto: FindLoginIdDto,
  ): Promise<{ verified: true }> {
    await this.resolveIdentityUser(dto, 'recovery');
    return { verified: true };
  }

  /** 비밀번호 재설정 — pin 단계. 신원 + 거래 PIN */
  async verifyRecoveryPin(
    dto: VerifyRecoveryPinDto,
  ): Promise<{ verified: true }> {
    const candidate = await this.resolveIdentityUser(dto, 'recovery');
    try {
      await this.userService.verifyTransactionPin(candidate.id, dto.pin);
    } catch {
      throw AuthDomainException.recoveryFailed();
    }
    return { verified: true };
  }

  /**
   * 비밀번호 재설정 완료.
   * 신원 + PIN 재검증 후 로그인 비밀번호 갱신, 전 세션 revoke.
   * 민감 기능 쿨다운 시각은 응답으로만 내려 FE가 미러링한다 (DB 컬럼은 후속).
   */
  async recoverAccount(
    dto: RecoverAccountDto,
  ): Promise<{ success: true; sensitiveActionsLockedUntil: string }> {
    if (!isValidLoginPassword(dto.newLoginPassword)) {
      throw AuthDomainException.invalidPassword();
    }

    const candidate = await this.resolveIdentityUser(dto, 'recovery');
    try {
      await this.userService.verifyTransactionPin(candidate.id, dto.pin);
    } catch {
      throw AuthDomainException.recoveryFailed();
    }

    const passwordHash = await hashSecret(dto.newLoginPassword);
    await this.userService.updatePasswordHash(candidate.id, passwordHash);
    await this.logoutAll(candidate.id);

    const lockedUntil = new Date(Date.now() + 24 * 60 * 60 * 1000);
    return {
      success: true,
      sensitiveActionsLockedUntil: lockedUntil.toISOString(),
    };
  }

  /**
   * phone + name + birthDate + 계좌 끝 4자리로 사용자 확정.
   * mode에 따라 실패 예외만 다르게 던진다.
   */
  private async resolveIdentityUser(
    dto: FindLoginIdDto,
    mode: 'lookup' | 'recovery' | 'pin-reset',
  ): Promise<{ id: string; loginId: string }> {
    let phoneE164: string;
    try {
      phoneE164 = toPhoneE164(dto.phone);
    } catch {
      this.throwIdentityFail(mode);
    }

    const candidate = await this.userService.findUserForLoginIdLookup(
      phoneE164,
      dto.name,
      dto.birthDate,
    );
    if (!candidate) {
      this.throwIdentityFail(mode);
    }

    const encrypted = await this.userService.getBankAccountEncryptedForLookup(
      candidate.id,
    );
    if (!encrypted) {
      this.throwIdentityFail(mode);
    }

    const encryptionKey = this.configService.getOrThrow<string>(
      'ACCOUNT_ENCRYPTION_KEY',
    );
    let accountNumber: string;
    try {
      accountNumber = decryptAccountNumber(encrypted, encryptionKey);
    } catch {
      this.throwIdentityFail(mode);
    }

    const digits = accountNumber.replace(/\D/g, '');
    if (digits.slice(-4) !== dto.accountNumberLast4) {
      this.throwIdentityFail(mode);
    }

    return candidate;
  }

  private throwIdentityFail(mode: 'lookup' | 'recovery' | 'pin-reset'): never {
    if (mode === 'lookup') {
      throw AuthDomainException.loginIdLookupFailed();
    }
    if (mode === 'pin-reset') {
      throw AuthDomainException.pinResetFailed();
    }
    throw AuthDomainException.recoveryFailed();
  }

  /**
   * 로그인 사용자 거래 PIN 분실 재설정 — verify 단계.
   * 신원은 세션 userId와 일치해야 한다.
   */
  async verifyPinResetIdentity(
    userId: string,
    dto: FindLoginIdDto,
  ): Promise<{ verified: true }> {
    const candidate = await this.resolveIdentityUser(dto, 'pin-reset');
    if (candidate.id !== userId) {
      throw AuthDomainException.pinResetFailed();
    }
    return { verified: true };
  }

  /**
   * 로그인 사용자 거래 PIN 분실 재설정 완료.
   * 신원 재검증 후 새 PIN 해시 갱신. 세션은 유지.
   */
  async resetTransactionPin(
    userId: string,
    dto: ResetTransactionPinDto,
  ): Promise<{ success: true }> {
    if (!/^\d{6}$/.test(dto.newPin)) {
      throw AuthDomainException.invalidPin();
    }

    const candidate = await this.resolveIdentityUser(dto, 'pin-reset');
    if (candidate.id !== userId) {
      throw AuthDomainException.pinResetFailed();
    }

    const pinPepper = this.configService.getOrThrow<string>(
      'TRANSACTION_PIN_PEPPER',
    );
    const pinHash = await hashTransactionPin(dto.newPin, pinPepper);
    await this.userService.updatePinHash(userId, pinHash);

    return { success: true };
  }

  async register(dto: RegisterDto): Promise<RegisterResponse> {
    this.assertRequiredConsents(dto.consents);

    let phoneE164: string;
    try {
      phoneE164 = toPhoneE164(dto.phone);
    } catch {
      throw AuthDomainException.invalidPhone();
    }

    let residentRegistrationNumber: string;
    let birthDate: string;
    let genderCode: ReturnType<
      typeof parseResidentRegistrationNumber
    >['genderCode'];
    try {
      ({ residentRegistrationNumber, birthDate, genderCode } =
        parseResidentRegistrationNumber(dto.residentRegistrationNumber));
    } catch {
      throw AuthDomainException.invalidRrn();
    }

    const loginId = dto.loginId.toLowerCase();
    if (RESERVED_LOGIN_IDS.has(loginId)) {
      throw AuthDomainException.invalidLoginId();
    }

    const identityName = dto.name.trim();
    const accountHolderName = dto.bankAccountHolderName.trim();
    const nickname = dto.nickname?.trim() || null;

    if (accountHolderName !== identityName) {
      throw AuthDomainException.nameMismatch();
    }

    const bank = await this.banksService.findActiveByCode(dto.bankCode);
    if (!bank) {
      throw AuthDomainException.invalidBankCode();
    }

    const identityPepper =
      this.configService.getOrThrow<string>('IDENTITY_PEPPER');
    const encryptionKey = this.configService.getOrThrow<string>(
      'ACCOUNT_ENCRYPTION_KEY',
    );
    const pinPepper = this.configService.getOrThrow<string>(
      'TRANSACTION_PIN_PEPPER',
    );

    const accountNumber = dto.bankAccountNumber.replace(/\D/g, '');
    if (accountNumber.length < 10) {
      throw AuthDomainException.invalidAccountNumber();
    }

    const accountNumberHash = hashAccountNumber(accountNumber, identityPepper);

    const [passwordHash, pinHash, accountNumberEncrypted] = await Promise.all([
      hashSecret(dto.password),
      hashTransactionPin(dto.pin, pinPepper),
      Promise.resolve(encryptAccountNumber(accountNumber, encryptionKey)),
    ]);

    const consents = dto.consents.map((item) => ({
      consentType: item.type,
      documentVersion: item.version,
      isAgreed: item.agreed,
      agreedAt: item.agreed ? new Date() : null,
    }));

    let userId: string;
    try {
      userId = await this.dataSource.transaction(async (manager) => {
        const user = await this.userService.createUserInTransaction(manager, {
          loginId,
          passwordHash,
          phoneE164,
          name: identityName,
          residentRegistrationNumber,
          birthDate,
          genderCode,
          mobileCarrier: dto.mobileCarrier,
          nickname,
          pinHash,
          bankCode: dto.bankCode,
          accountNumberEncrypted,
          accountNumberHash,
          accountNumberMasked: maskAccountNumber(accountNumber),
          holderName: accountHolderName,
          consents,
        });

        const adminUserIds =
          await this.userService.findActiveAdminUserIds(manager);
        await this.notificationService.createRegistrationRequestedInTransaction(
          manager,
          {
            applicantUserId: user.id,
            recipientUserIds: adminUserIds,
          },
        );

        return user.id;
      });
    } catch (error) {
      this.rethrowUniqueViolation(error);
      throw error;
    }

    const user = await this.userService.findById(userId);
    if (!user) {
      throw AuthDomainException.invalidCredentials();
    }

    return {
      userId: user.id,
      status: user.status,
      nextAction: 'WAIT_FOR_APPROVAL',
    };
  }

  /**
   * 로그인. ACTIVE/PENDING/REJECTED 허용, SUSPENDED/WITHDRAWN 차단.
   * ACTIVE ADMIN/SYS_ADMIN은 관리자 전용 로그인으로 유도한다.
   */
  async login(
    dto: LoginDto,
    meta?: {
      ipAddress?: string | null;
      userAgent?: string | null;
      deviceName?: string | null;
    },
  ): Promise<AuthTokensResponse> {
    const user = await this.userService.findByLoginId(dto.loginId);
    if (!user) {
      throw AuthDomainException.invalidCredentials();
    }

    this.assertLoginAllowed(user.status);

    const matched = await verifySecret(dto.password, user.passwordHash);
    if (!matched) {
      throw AuthDomainException.invalidCredentials();
    }

    if (await this.userService.hasActiveAdminRole(user.id)) {
      throw AuthDomainException.adminLoginRequired();
    }

    const nickname = await this.userService.getNicknameByUserId(user.id);
    const role = await this.userService.getPrimaryRole(user.id);
    const tokens = await this.createSessionTokens(user.id, role, user.status, {
      clientType: AuthClientType.USER,
      userAgent: meta?.userAgent ?? null,
      ipAddress: meta?.ipAddress ?? null,
      deviceName: meta?.deviceName ?? null,
    });
    await this.userService.touchLastLogin(user.id);

    return {
      user: {
        id: user.id,
        loginId: user.loginId,
        nickname,
        phoneE164: user.phoneE164,
      },
      tokens: {
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken,
        expiresInSec: tokens.expiresInSec,
      },
      nextAction: this.toNextAction(user.status),
    };
  }

  async getMe(userId: string): Promise<{
    id: string;
    loginId: string;
    name: string;
    nickname: string | null;
    status: UserStatus;
    bankAccount: { status: UserBankAccountStatus | null };
    permissions: { canTrade: boolean; canUsePartnerExchange: boolean };
    nextAction: 'NONE' | 'WAIT_FOR_APPROVAL' | 'ACTION_REQUIRED';
  }> {
    return this.userService.getMe(userId);
  }

  async getRegistrationStatus(userId: string): Promise<{
    userStatus: UserStatus;
    bankAccountStatus: UserBankAccountStatus | null;
    registrationStatus: 'UNDER_REVIEW' | 'ACTION_REQUIRED' | 'COMPLETED';
    submittedAt: Date;
    rejection: { reason: string | null; rejectedAt: Date | null } | null;
  }> {
    return this.userService.getRegistrationStatus(userId);
  }

  async updateRegistration(
    userId: string,
    dto: UpdateRegistrationDto,
  ): Promise<{
    userId: string;
    userStatus: UserStatus;
    bankAccountStatus: UserBankAccountStatus;
    registrationStatus: 'UNDER_REVIEW' | 'ACTION_REQUIRED' | 'COMPLETED';
  }> {
    const identityPepper =
      this.configService.getOrThrow<string>('IDENTITY_PEPPER');
    const encryptionKey = this.configService.getOrThrow<string>(
      'ACCOUNT_ENCRYPTION_KEY',
    );
    return this.userService.resubmitRegistration(userId, dto, {
      identityPepper,
      encryptionKey,
    });
  }

  async refresh(dto: RefreshTokenDto): Promise<{
    accessToken: string;
    refreshToken: string;
    expiresInSec: number;
  }> {
    const session = await this.resolveActiveSessionForRefresh(dto.refreshToken);
    const user = await this.userService.findById(session.userId);
    if (!user || user.status !== UserStatus.ACTIVE) {
      throw AuthDomainException.invalidRefreshToken();
    }

    if (await this.userService.hasActiveAdminRole(user.id)) {
      throw AuthDomainException.adminLoginRequired();
    }

    const role = await this.userService.getPrimaryRole(session.userId);
    const tokens = await this.rotateSessionTokens(session, {
      clientType: AuthClientType.USER,
      role,
      status: user.status,
    });

    return {
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      expiresInSec: tokens.expiresInSec,
    };
  }

  async logout(sessionId: string): Promise<void> {
    await this.sessionRepository.update(
      { id: sessionId, status: UserSessionStatus.ACTIVE },
      {
        status: UserSessionStatus.REVOKED,
        revokedAt: new Date(),
        revokeReason: 'LOGOUT',
      },
    );
  }

  async logoutByRefreshToken(refreshToken: string): Promise<void> {
    const refreshTokenHash = hashRefreshToken(refreshToken);
    await this.sessionRepository.update(
      { refreshTokenHash, status: UserSessionStatus.ACTIVE },
      {
        status: UserSessionStatus.REVOKED,
        revokedAt: new Date(),
        revokeReason: 'LOGOUT',
      },
    );
  }

  async logoutAll(userId: string): Promise<void> {
    await this.sessionRepository.update(
      { userId, status: UserSessionStatus.ACTIVE },
      {
        status: UserSessionStatus.REVOKED,
        revokedAt: new Date(),
        revokeReason: 'LOGOUT_ALL',
      },
    );
  }

  /**
   * 로그인된 사용자 비밀번호 변경.
   * 성공 시 현재 세션만 남기고 다른 기기 세션을 종료한다.
   */
  async changePassword(
    userId: string,
    currentSessionId: string,
    dto: ChangePasswordDto,
  ): Promise<{ success: true }> {
    if (!isValidLoginPassword(dto.newPassword)) {
      throw AuthDomainException.invalidPassword();
    }
    if (dto.currentPassword === dto.newPassword) {
      throw AuthDomainException.samePassword();
    }

    const user = await this.userService.findById(userId);
    if (!user) {
      throw AuthDomainException.sessionNotFound();
    }

    const matched = await verifySecret(dto.currentPassword, user.passwordHash);
    if (!matched) {
      throw AuthDomainException.passwordIncorrect();
    }

    const passwordHash = await hashSecret(dto.newPassword);
    await this.userService.updatePasswordHash(userId, passwordHash);
    await this.revokeOtherSessionsForUser(userId, currentSessionId);

    return { success: true };
  }

  /**
   * 로그인된 사용자 거래 PIN 변경.
   * 세션은 유지한다. 복구 쿨다운(SENSITIVE_LOCKED) 서버 검사는 Recovery 연동 후.
   */
  async changeTransactionPin(
    userId: string,
    dto: ChangeTransactionPinDto,
  ): Promise<{ success: true }> {
    if (!/^\d{6}$/.test(dto.currentPin) || !/^\d{6}$/.test(dto.newPin)) {
      throw AuthDomainException.invalidPin();
    }
    if (dto.currentPin === dto.newPin) {
      throw AuthDomainException.invalidPin();
    }

    await this.userService.verifyTransactionPin(userId, dto.currentPin);

    const pinPepper = this.configService.getOrThrow<string>(
      'TRANSACTION_PIN_PEPPER',
    );
    const pinHash = await hashTransactionPin(dto.newPin, pinPepper);
    await this.userService.updatePinHash(userId, pinHash);

    return { success: true };
  }

  async countActiveSessions(userId: string): Promise<number> {
    return this.sessionRepository.count({
      where: { userId, status: UserSessionStatus.ACTIVE },
    });
  }

  async listSessionsForUser(
    userId: string,
    currentSessionId: string,
  ): Promise<
    Array<{
      id: string;
      deviceName: string | null;
      userAgent: string | null;
      ipAddress: string | null;
      status: UserSessionStatus;
      createdAt: Date;
      lastUsedAt: Date | null;
      expiresAt: Date;
      current: boolean;
    }>
  > {
    const rows = await this.sessionRepository.find({
      where: { userId, status: UserSessionStatus.ACTIVE },
      order: { createdAt: 'DESC' },
    });
    return rows.map((row) => ({
      id: row.id,
      deviceName: row.deviceName,
      userAgent: row.userAgent,
      ipAddress: row.ipAddress,
      status: row.status,
      createdAt: row.createdAt,
      lastUsedAt: row.lastUsedAt,
      expiresAt: row.expiresAt,
      current: row.id === currentSessionId,
    }));
  }

  async revokeSessionForUser(
    userId: string,
    sessionId: string,
    revokeReason = 'SESSION_REVOKED',
  ): Promise<void> {
    const result = await this.sessionRepository.update(
      { id: sessionId, userId, status: UserSessionStatus.ACTIVE },
      {
        status: UserSessionStatus.REVOKED,
        revokedAt: new Date(),
        revokeReason,
      },
    );
    if (!result.affected) {
      throw AuthDomainException.sessionNotFound();
    }
  }

  async revokeOtherSessionsForUser(
    userId: string,
    currentSessionId: string,
  ): Promise<void> {
    await this.sessionRepository
      .createQueryBuilder()
      .update(UserSessionEntity)
      .set({
        status: UserSessionStatus.REVOKED,
        revokedAt: new Date(),
        revokeReason: 'LOGOUT_OTHERS',
      })
      .where('user_id = :userId', { userId })
      .andWhere('status = :status', { status: UserSessionStatus.ACTIVE })
      .andWhere('id <> :currentSessionId', { currentSessionId })
      .execute();
  }

  /**
   * 대상 사용자의 ACTIVE 세션을 모두 REVOKED로 바꾼다.
   * 정지·탈퇴·관리자 권한 변경 트랜잭션에서 EntityManager와 함께 호출한다.
   * @returns 폐기된 ACTIVE 세션 수
   */
  async revokeAllActiveSessionsInTransaction(
    manager: EntityManager,
    userId: string,
    revokeReason: string,
  ): Promise<number> {
    const result = await manager.getRepository(UserSessionEntity).update(
      { userId, status: UserSessionStatus.ACTIVE },
      {
        status: UserSessionStatus.REVOKED,
        revokedAt: new Date(),
        revokeReason,
      },
    );
    return result.affected ?? 0;
  }

  async revokeAllActiveSessions(
    userId: string,
    revokeReason: string,
  ): Promise<void> {
    await this.sessionRepository.update(
      { userId, status: UserSessionStatus.ACTIVE },
      {
        status: UserSessionStatus.REVOKED,
        revokedAt: new Date(),
        revokeReason,
      },
    );
  }

  /**
   * Refresh 토큰으로 ACTIVE 세션을 찾는다.
   * previous_hash 매칭 시 재사용 공격으로 전체 세션을 폐기한다.
   */
  async resolveActiveSessionForRefresh(
    refreshToken: string,
  ): Promise<UserSessionEntity> {
    const refreshTokenHash = hashRefreshToken(refreshToken);

    const reused = await this.sessionRepository.findOne({
      where: { previousRefreshTokenHash: refreshTokenHash },
    });
    if (reused) {
      await this.revokeAllActiveSessions(reused.userId, 'REFRESH_TOKEN_REUSE');
      throw AuthDomainException.refreshTokenReuse();
    }

    const session = await this.sessionRepository.findOne({
      where: { refreshTokenHash },
    });

    if (
      !session ||
      session.status !== UserSessionStatus.ACTIVE ||
      session.expiresAt.getTime() < Date.now()
    ) {
      throw AuthDomainException.invalidRefreshToken();
    }

    return session;
  }

  async createSessionTokens(
    userId: string,
    role: string,
    status: UserStatus,
    options: CreateSessionTokensOptions,
  ): Promise<AuthTokenPair> {
    const refreshToken = generateRefreshToken();
    const refreshTokenHash = hashRefreshToken(refreshToken);
    const refreshExpiresSec =
      options.refreshExpiresSec ??
      Number(this.configService.getOrThrow<string>('JWT_REFRESH_EXPIRES_SEC'));
    const accessExpiresSec =
      options.accessExpiresSec ??
      Number(this.configService.getOrThrow<string>('JWT_ACCESS_EXPIRES_SEC'));

    const session = this.sessionRepository.create({
      userId,
      refreshTokenHash,
      previousRefreshTokenHash: null,
      deviceId: null,
      deviceName: options.deviceName ?? null,
      userAgent: options.userAgent ?? null,
      ipAddress: options.ipAddress ?? null,
      status: UserSessionStatus.ACTIVE,
      expiresAt: new Date(Date.now() + refreshExpiresSec * 1000),
      lastUsedAt: new Date(),
      revokedAt: null,
      revokeReason: null,
    });
    await this.sessionRepository.save(session);

    const accessToken = await this.signAccessToken(
      userId,
      session.id,
      role,
      status,
      options.clientType,
      accessExpiresSec,
    );
    return {
      accessToken,
      refreshToken,
      expiresInSec: accessExpiresSec,
      sessionId: session.id,
    };
  }

  async rotateSessionTokens(
    session: UserSessionEntity,
    options: RotateSessionTokensOptions,
  ): Promise<AuthTokenPair> {
    const newRefreshToken = generateRefreshToken();
    const newHash = hashRefreshToken(newRefreshToken);
    const refreshExpiresSec =
      options.refreshExpiresSec ??
      Number(this.configService.getOrThrow<string>('JWT_REFRESH_EXPIRES_SEC'));
    const accessExpiresSec =
      options.accessExpiresSec ??
      Number(this.configService.getOrThrow<string>('JWT_ACCESS_EXPIRES_SEC'));

    session.previousRefreshTokenHash = session.refreshTokenHash;
    session.refreshTokenHash = newHash;
    session.expiresAt = new Date(Date.now() + refreshExpiresSec * 1000);
    session.lastUsedAt = new Date();
    await this.sessionRepository.save(session);

    const accessToken = await this.signAccessToken(
      session.userId,
      session.id,
      options.role,
      options.status,
      options.clientType,
      accessExpiresSec,
    );

    return {
      accessToken,
      refreshToken: newRefreshToken,
      expiresInSec: accessExpiresSec,
      sessionId: session.id,
    };
  }

  private assertLoginAllowed(status: UserStatus): void {
    switch (status) {
      case UserStatus.ACTIVE:
      case UserStatus.PENDING:
      case UserStatus.REJECTED:
        return;
      case UserStatus.SUSPENDED:
        throw AuthDomainException.accountSuspended();
      case UserStatus.WITHDRAWN:
        throw AuthDomainException.accountWithdrawn();
      default:
        throw AuthDomainException.invalidCredentials();
    }
  }

  private async signAccessToken(
    userId: string,
    sessionId: string,
    role: string,
    status: UserStatus,
    clientType: AuthClientType,
    accessExpiresSec: number,
  ): Promise<string> {
    return this.jwtService.signAsync(
      {
        sub: userId,
        sid: sessionId,
        role,
        roles: [role],
        status,
        tokenType: 'access',
        clientType,
      },
      {
        secret: this.configService.getOrThrow<string>('JWT_ACCESS_SECRET'),
        expiresIn: accessExpiresSec,
      },
    );
  }

  private assertRequiredConsents(consents: RegisterDto['consents']): void {
    const required: ConsentType[] = [
      ConsentType.SERVICE,
      ConsentType.PRIVACY,
      ConsentType.UNIQUE_IDENTIFIER,
      ConsentType.BANK_ACCOUNT,
    ];
    const map = new Map<string, boolean>();
    for (const consent of consents) {
      const key = `${consent.type}:${consent.version}`;
      if (map.has(key)) {
        throw AuthDomainException.duplicateConsent();
      }
      map.set(key, consent.agreed);
    }
    for (const type of required) {
      const agreed = consents.some(
        (consent) => consent.type === type && consent.agreed,
      );
      if (!agreed) {
        throw AuthDomainException.consentRequired();
      }
    }
  }

  private toNextAction(
    status: UserStatus,
  ): 'NONE' | 'WAIT_FOR_APPROVAL' | 'ACTION_REQUIRED' {
    if (status === UserStatus.ACTIVE) {
      return 'NONE';
    }
    if (status === UserStatus.REJECTED) {
      return 'ACTION_REQUIRED';
    }
    return 'WAIT_FOR_APPROVAL';
  }

  private rethrowUniqueViolation(error: unknown): void {
    if (!(error instanceof QueryFailedError)) {
      return;
    }
    const driverError = error.driverError as {
      code?: string;
      constraint?: string;
    };
    if (driverError.code !== '23505') {
      return;
    }
    const constraint = driverError.constraint ?? '';
    if (constraint.includes('login_id')) {
      throw AuthDomainException.loginIdTaken();
    }
    if (constraint.includes('nickname')) {
      throw AuthDomainException.nicknameTaken();
    }
    if (constraint.includes('phone_e164')) {
      throw AuthDomainException.phoneExists();
    }
    if (constraint.includes('resident_registration_number')) {
      throw AuthDomainException.identityExists();
    }
    if (constraint.includes('account_number_hash')) {
      throw AuthDomainException.accountNumberTaken();
    }
  }
}
