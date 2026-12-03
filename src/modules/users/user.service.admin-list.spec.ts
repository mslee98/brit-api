import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

import { AuditLogService } from '../admins/audit-log.service';
import { AuthService } from '../auth/auth.service';
import { BanksService } from '../banks/banks.service';
import { CoinService } from '../coins/coin.service';
import { CoinWalletStatus } from '../coins/domain/enums/coin-wallet-status.enum';
import { UserCoinWalletEntity } from '../coins/infrastructure/entities/user-coin-wallet.entity';
import { NotificationService } from '../notifications/notification.service';
import { AdminWalletStatusView } from './dto/admin-user-ops-snapshot.dto';
import { UserBankAccountStatus } from './domain/enums/user-bank-account-status.enum';
import { UserStatus } from './domain/enums/user-status.enum';
import { UserBankAccountEntity } from './infrastructure/entities/user-bank-account.entity';
import { UserEntity } from './infrastructure/entities/user.entity';
import { UserProfileEntity } from './infrastructure/entities/user-profile.entity';
import { UserRoleEntity } from './infrastructure/entities/user-role.entity';
import { UserService } from './user.service';

describe('UserService admin user list extras', () => {
  const userId = 'user-1';
  let userRepository: {
    findOne: jest.Mock;
    createQueryBuilder: jest.Mock;
  };
  let bankAccountRepository: { find: jest.Mock };
  let walletFind: jest.Mock;
  let service: UserService;

  beforeEach(async () => {
    userRepository = {
      findOne: jest.fn(),
      createQueryBuilder: jest.fn(),
    };
    bankAccountRepository = { find: jest.fn().mockResolvedValue([]) };
    walletFind = jest.fn().mockResolvedValue([]);

    const module = await Test.createTestingModule({
      providers: [
        UserService,
        {
          provide: DataSource,
          useValue: {
            getRepository: jest.fn((entity: unknown) => {
              if (entity === UserCoinWalletEntity) {
                return { find: walletFind };
              }
              return { find: jest.fn() };
            }),
          },
        },
        {
          provide: ConfigService,
          useValue: {
            getOrThrow: jest.fn((key: string) => {
              if (key === 'IDENTITY_PEPPER') return 'pepper';
              if (key === 'ACCOUNT_ENCRYPTION_KEY') {
                return '0123456789abcdef0123456789abcdef';
              }
              if (key === 'TRANSACTION_PIN_PEPPER') return 'pin-pepper';
              throw new Error(key);
            }),
          },
        },
        { provide: NotificationService, useValue: {} },
        { provide: CoinService, useValue: {} },
        { provide: BanksService, useValue: {} },
        { provide: AuthService, useValue: {} },
        { provide: AuditLogService, useValue: {} },
        { provide: getRepositoryToken(UserEntity), useValue: userRepository },
        {
          provide: getRepositoryToken(UserProfileEntity),
          useValue: {},
        },
        { provide: getRepositoryToken(UserRoleEntity), useValue: {} },
        {
          provide: getRepositoryToken(UserBankAccountEntity),
          useValue: bankAccountRepository,
        },
      ],
    }).compile();

    service = module.get(UserService);
  });

  function mockSearchPage(user: {
    id: string;
    status: UserStatus;
    loginId?: string;
    phoneE164?: string;
    registrationSubmittedAt?: Date;
    lastLoginAt?: Date | null;
    profile: { name: string; nickname: string | null };
  }) {
    const qb = {
      innerJoinAndSelect: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      skip: jest.fn().mockReturnThis(),
      take: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      getManyAndCount: jest.fn().mockResolvedValue([
        [
          {
            id: user.id,
            loginId: user.loginId ?? 'login',
            phoneE164: user.phoneE164 ?? '+821011111111',
            status: user.status,
            registrationSubmittedAt:
              user.registrationSubmittedAt ?? new Date('2026-01-01'),
            lastLoginAt: user.lastLoginAt ?? null,
            profile: user.profile,
          },
        ],
        1,
      ]),
    };
    userRepository.createQueryBuilder = jest.fn(() => qb);
  }

  it('ACTIVE 계좌가 있으면 bankStatus=ACTIVE, pending 변경 false', async () => {
    mockSearchPage({
      id: userId,
      status: UserStatus.ACTIVE,
      profile: { name: '김브릿', nickname: null },
    });
    bankAccountRepository.find.mockResolvedValue([
      {
        userId,
        status: UserBankAccountStatus.ACTIVE,
        replacesBankAccountId: null,
      },
    ]);
    walletFind.mockResolvedValue([
      { userId, status: CoinWalletStatus.ACTIVE },
    ]);

    const result = await service.searchUsers({ page: 1, size: 20 });
    expect(result.items[0]).toMatchObject({
      bankStatus: UserBankAccountStatus.ACTIVE,
      walletStatus: AdminWalletStatusView.NORMAL,
      pendingBankAccountChange: false,
    });
  });

  it('계좌 변경 PENDING이면 pendingBankAccountChange=true, bankStatus는 ACTIVE', async () => {
    mockSearchPage({
      id: userId,
      status: UserStatus.ACTIVE,
      profile: { name: '김브릿', nickname: null },
    });
    bankAccountRepository.find.mockResolvedValue([
      {
        userId,
        status: UserBankAccountStatus.ACTIVE,
        replacesBankAccountId: null,
      },
      {
        userId,
        status: UserBankAccountStatus.PENDING_APPROVAL,
        replacesBankAccountId: 'bank-active',
      },
    ]);

    const result = await service.searchUsers({ page: 1, size: 20 });
    expect(result.items[0]).toMatchObject({
      bankStatus: UserBankAccountStatus.ACTIVE,
      pendingBankAccountChange: true,
    });
  });

  it('계좌 없으면 bankStatus=null (추정 금지)', async () => {
    mockSearchPage({
      id: userId,
      status: UserStatus.ACTIVE,
      profile: { name: '김브릿', nickname: null },
    });
    bankAccountRepository.find.mockResolvedValue([]);

    const result = await service.searchUsers({ page: 1, size: 20 });
    expect(result.items[0].bankStatus).toBeNull();
    expect(result.items[0].pendingBankAccountChange).toBe(false);
  });

  it('가입용 PENDING_APPROVAL만 있으면 bankStatus=PENDING_APPROVAL', async () => {
    mockSearchPage({
      id: userId,
      status: UserStatus.PENDING,
      profile: { name: '김브릿', nickname: null },
    });
    bankAccountRepository.find.mockResolvedValue([
      {
        userId,
        status: UserBankAccountStatus.PENDING_APPROVAL,
        replacesBankAccountId: null,
      },
    ]);

    const result = await service.searchUsers({ page: 1, size: 20 });
    expect(result.items[0]).toMatchObject({
      bankStatus: UserBankAccountStatus.PENDING_APPROVAL,
      walletStatus: AdminWalletStatusView.RESTRICTED,
      pendingBankAccountChange: false,
    });
  });

  it('지갑 SUSPENDED면 walletStatus=LOCKED', async () => {
    mockSearchPage({
      id: userId,
      status: UserStatus.ACTIVE,
      profile: { name: '김브릿', nickname: null },
    });
    walletFind.mockResolvedValue([
      { userId, status: CoinWalletStatus.SUSPENDED },
    ]);

    const result = await service.searchUsers({ page: 1, size: 20 });
    expect(result.items[0].walletStatus).toBe(AdminWalletStatusView.LOCKED);
  });

  it('bankStatus·walletStatus·needsAction 필터를 쿼리에 넣는다', async () => {
    const andWhere = jest.fn().mockReturnThis();
    const qb = {
      innerJoinAndSelect: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      skip: jest.fn().mockReturnThis(),
      take: jest.fn().mockReturnThis(),
      andWhere,
      getManyAndCount: jest.fn().mockResolvedValue([[], 0]),
    };
    userRepository.createQueryBuilder = jest.fn(() => qb);

    await service.searchUsers({
      page: 1,
      size: 20,
      bankStatus: UserBankAccountStatus.ACTIVE,
      walletStatus: AdminWalletStatusView.LOCKED,
      needsAction: true,
    });

    const clauses = andWhere.mock.calls.map((call) => String(call[0]));
    expect(clauses.some((c) => c.includes('uba_active'))).toBe(true);
    expect(clauses.some((c) => c.includes('filterUserSuspended'))).toBe(true);
    expect(clauses.some((c) => c.includes('uba_chg'))).toBe(true);
  });
});
