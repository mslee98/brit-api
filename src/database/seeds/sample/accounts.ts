import { randomUUID } from 'crypto';

import type { INestApplicationContext } from '@nestjs/common';
import type { DataSource } from 'typeorm';

import {
  hashSecret,
  hashTransactionPin,
} from '../../../common/utils/password.util';
import { AuthService } from '../../../modules/auth/auth.service';
import { CoinService } from '../../../modules/coins/coin.service';
import { CoinLedgerEntryType } from '../../../modules/coins/domain/enums/coin-ledger-entry-type.enum';
import { CoinSourceType } from '../../../modules/coins/domain/enums/coin-source-type.enum';
import { ConsentType } from '../../../modules/users/domain/enums/consent-type.enum';
import { MobileCarrier } from '../../../modules/users/domain/enums/mobile-carrier.enum';
import { RegistrationRejectTarget } from '../../../modules/users/dto/approve-user-registration.dto';
import { UserService } from '../../../modules/users/user.service';

export const SAMPLE_PIN = '611390';
export const SAMPLE_BANK_CODE = '090';
const SYSADMIN_PIN = '000000';

/** 시드가 만든 id를 단계 사이에 넘기는 평범한 객체 */
export type SampleContext = {
  now: Date;
  password: string;
  sysadminId: string;
  adminIds: { admin01: string; admin02: string };
  /** loginId → userId */
  users: Record<string, string>;
  partners: Record<
    'SAMPLESHOP' | 'DEMOMALL',
    {
      partnerId: string;
      clientId: string;
      publicClientId: string;
      assetId: string;
    }
  >;
  sampleShopSecrets: {
    clientId: string;
    apiSecret: string;
    operationsSigningSecret: string;
    webhookSecret: string;
  } | null;
};

type AdminSeed = {
  loginId: string;
  name: string;
  phoneE164: string;
  rrn: string;
  role: 'SYS_ADMIN' | 'ADMIN';
  level: number;
  isLeader: boolean;
};

const ADMINS: AdminSeed[] = [
  {
    loginId: 'sysadmin',
    name: '시스템관리자',
    phoneE164: '+821099999999',
    rrn: '800101-1000000',
    role: 'SYS_ADMIN',
    level: 3,
    isLeader: true,
  },
  {
    loginId: 'admin01',
    name: '운영담당일',
    phoneE164: '+821099990001',
    rrn: '850101-1000001',
    role: 'ADMIN',
    level: 2,
    isLeader: true,
  },
  {
    loginId: 'admin02',
    name: '운영담당이',
    phoneE164: '+821099990002',
    rrn: '860101-2000002',
    role: 'ADMIN',
    level: 1,
    isLeader: false,
  },
];

/** 관리자는 가입 심사 대상이 아니라 sysadmin 시드처럼 바로 만든다 */
export async function createAdmins(
  dataSource: DataSource,
  input: { sysadminPassword: string; password: string; pinPepper: string },
): Promise<Pick<SampleContext, 'sysadminId' | 'adminIds'>> {
  const ids: Record<string, string> = {};
  const pinHash = await hashTransactionPin(SYSADMIN_PIN, input.pinPepper);
  const sysadminHash = await hashSecret(input.sysadminPassword);
  const passwordHash = await hashSecret(input.password);

  await dataSource.transaction(async (manager) => {
    for (const admin of ADMINS) {
      const [{ id }]: Array<{ id: string }> = await manager.query(
        `INSERT INTO users (login_id, password_hash, phone_e164, status, registration_submitted_at)
         VALUES ($1, $2, $3, 'PENDING', now()) RETURNING id`,
        [
          admin.loginId,
          admin.role === 'SYS_ADMIN' ? sysadminHash : passwordHash,
          admin.phoneE164,
        ],
      );
      ids[admin.loginId] = id;
      await manager.query(
        `INSERT INTO user_profiles (user_id, name, resident_registration_number, birth_date,
           gender_code, mobile_carrier, nickname, pin_hash)
         VALUES ($1, $2, $3, $4, 'M', 'SKT', $5, $6)`,
        [
          id,
          admin.name,
          admin.rrn,
          `19${admin.rrn.slice(0, 2)}-01-01`,
          admin.loginId,
          pinHash,
        ],
      );
      await manager.query(
        `INSERT INTO user_roles (user_id, role, status, granted_by_user_id)
         VALUES ($1, $2, 'ACTIVE', $3)`,
        [id, admin.role, ids.sysadmin === id ? null : ids.sysadmin],
      );
      await manager.query(
        `INSERT INTO admin_profiles (user_id, admin_level, is_leader, can_view_revenue,
           can_view_full_identity, is_active)
         VALUES ($1, $2, $3, $4, false, true)`,
        [id, admin.level, admin.isLeader, admin.role === 'SYS_ADMIN'],
      );
      await manager.query(
        `INSERT INTO user_coin_wallets (user_id, non_sellable_balance, sellable_balance,
           locked_non_sellable_balance, locked_sellable_balance, pending_sellable_balance, status)
         VALUES ($1, 0, 0, 0, 0, 0, 'ACTIVE')`,
        [id],
      );
      await manager.query(
        `UPDATE users SET status = 'ACTIVE', approved_at = now(), approved_by_user_id = $2
          WHERE id = $1`,
        [id, ids.sysadmin],
      );
    }
  });

  return {
    sysadminId: ids.sysadmin,
    adminIds: { admin01: ids.admin01, admin02: ids.admin02 },
  };
}

type MemberSeed = { loginId: string; name: string };

/** 실제 가입 화면과 같은 경로 — 가입 신청만 하고 심사는 따로 한다 */
export const MEMBERS: MemberSeed[] = [
  { loginId: 'user01', name: '김하늘' },
  { loginId: 'user02', name: '이도윤' },
  { loginId: 'user03', name: '박서연' },
  { loginId: 'user04', name: '최지호' },
  { loginId: 'user05', name: '정민서' },
  { loginId: 'user06', name: '강예준' },
  { loginId: 'user07', name: '조수아' },
  { loginId: 'user08', name: '윤시우' },
  { loginId: 'user09', name: '장하은' },
  { loginId: 'user10', name: '임주원' },
  { loginId: 'user11', name: '권도현' },
  { loginId: 'user12', name: '황서윤' },
  { loginId: 'user13', name: '안지민' },
  { loginId: 'user14', name: '송유준' },
  { loginId: 'user15', name: '전채원' },
  { loginId: 'user16', name: '홍민재' },
  { loginId: 'user17', name: '유가은' },
  { loginId: 'user18', name: '고태윤' },
  { loginId: 'user19', name: '문소율' },
  { loginId: 'user20', name: '양현우' },
  { loginId: 'owner01', name: '한샘플' },
  { loginId: 'manager01', name: '오매니' },
  { loginId: 'owner02', name: '서데모' },
  { loginId: 'pend01', name: '신대기' },
  { loginId: 'pend02', name: '문대기' },
  { loginId: 'rej01', name: '배반려' },
];

async function registerMember(
  authService: AuthService,
  member: MemberSeed,
  index: number,
  password: string,
): Promise<string> {
  const serial = String(index + 1).padStart(4, '0');
  const genderDigit = index % 2 === 0 ? '1' : '2';
  const { userId } = await authService.register({
    loginId: member.loginId,
    password,
    name: member.name,
    residentRegistrationNumber: `9${index % 10}0${(index % 9) + 1}15-${genderDigit}00${serial}`,
    mobileCarrier: MobileCarrier.SKT,
    phone: `0107000${serial}`,
    nickname: `${member.name}${serial.slice(2)}`,
    bankCode: SAMPLE_BANK_CODE,
    bankAccountNumber: `33330100${serial}`,
    bankAccountHolderName: member.name,
    pin: SAMPLE_PIN,
    consents: [
      ConsentType.SERVICE,
      ConsentType.PRIVACY,
      ConsentType.UNIQUE_IDENTIFIER,
      ConsentType.BANK_ACCOUNT,
    ].map((type) => ({ type, version: '1.0', agreed: true })),
  });
  return userId;
}

/** 가입 → 승인/반려/대기, 계좌 변경 3종, Coin 지급까지 */
export async function seedMembers(
  app: INestApplicationContext,
  dataSource: DataSource,
  ctx: SampleContext,
): Promise<void> {
  const authService = app.get(AuthService);
  const userService = app.get(UserService);
  const coinService = app.get(CoinService);

  for (const [index, member] of MEMBERS.entries()) {
    ctx.users[member.loginId] = await registerMember(
      authService,
      member,
      index,
      ctx.password,
    );
  }

  const checklist = {
    identityChecked: true,
    phoneChecked: true,
    bankAccountChecked: true,
    holderNameMatched: true,
  };
  for (const member of MEMBERS) {
    if (member.loginId.startsWith('pend')) {
      continue;
    }
    if (member.loginId === 'rej01') {
      await userService.rejectRegistration(ctx.sysadminId, ctx.users.rej01, {
        targets: [RegistrationRejectTarget.BANK_ACCOUNT],
        reasonCode: 'BANK_ACCOUNT_HOLDER_MISMATCH',
        reason:
          '예금주가 신분증 이름과 달라요. 본인 명의 계좌로 다시 신청해 주세요.',
        ...checklist,
        bankAccountChecked: false,
        holderNameMatched: false,
      });
      continue;
    }
    await userService.approveRegistration(
      ctx.sysadminId,
      ctx.users[member.loginId],
      { ...checklist, reviewReason: '서류 확인 완료' },
    );
  }

  // 판매자: 판매 가능 Coin (관리자 조정) — 기존 시드와 같은 경로
  for (const loginId of [
    'user01',
    'user02',
    'user03',
    'user08',
    'user09',
    'user11',
    'user13',
    'user15',
    'user17',
    'user19',
  ]) {
    await dataSource.transaction((manager) =>
      coinService.creditSellable(manager, {
        userId: ctx.users[loginId],
        amount: '1000000',
        sourceType: CoinSourceType.ADMIN_ADJUSTMENT,
        sourceId: null,
        entryType: CoinLedgerEntryType.ADMIN_CREDIT,
        referenceType: 'SEED',
        referenceId: randomUUID(),
        description: 'seed-sample-data',
        isSellable: true,
      }),
    );
  }
  // 업체 충전용: Brit에서 산 Coin (구매 완료 내역이 어드민에 보인다)
  for (const loginId of [
    'user01',
    'user02',
    'user03',
    'user04',
    'user05',
    'user06',
  ]) {
    const purchase = await coinService.createCoinPurchase(
      ctx.sysadminId,
      ctx.users[loginId],
      '300000',
    );
    await coinService.completeCoinPurchase(purchase.id, ctx.sysadminId);
  }

  // 계좌 변경: 승인 · 반려 · 대기
  const requestChange = async (loginId: string, accountNumber: string) => {
    await userService.requestBankAccountChange(ctx.users[loginId], {
      pin: SAMPLE_PIN,
      bankCode: '088',
      accountNumber,
    });
    const [{ id }]: Array<{ id: string }> = await dataSource.query(
      `SELECT id FROM user_bank_accounts
        WHERE user_id = $1 AND status = 'PENDING_APPROVAL'
        ORDER BY requested_at DESC LIMIT 1`,
      [ctx.users[loginId]],
    );
    return id;
  };
  await userService.approveBankAccountChange(
    ctx.adminIds.admin01,
    ctx.users.user06,
    await requestChange('user06', '1100220330006'),
  );
  await userService.rejectBankAccountChange(
    ctx.adminIds.admin01,
    ctx.users.user07,
    await requestChange('user07', '1100220330007'),
    { reason: '계좌 예금주가 회원 이름과 달라요.' },
  );
  await requestChange('user05', '1100220330005');
}
