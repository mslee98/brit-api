import { ConflictException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

import { encryptAccountNumber } from '../../common/utils/account-crypto.util';
import { AuditLogService } from '../admins/audit-log.service';
import { AuthService } from '../auth/auth.service';
import { AuthDomainException } from '../auth/exceptions/auth.exceptions';
import { BanksService } from '../banks/banks.service';
import { CoinService } from '../coins/coin.service';
import { NotificationService } from '../notifications/notification.service';
import { UserBankAccountStatus } from './domain/enums/user-bank-account-status.enum';
import { UserStatus } from './domain/enums/user-status.enum';
import { UserBankAccountDomainException } from './exceptions/user-bank-account.exceptions';
import { UserBankAccountEntity } from './infrastructure/entities/user-bank-account.entity';
import { UserEntity } from './infrastructure/entities/user.entity';
import { UserProfileEntity } from './infrastructure/entities/user-profile.entity';
import { UserRoleEntity } from './infrastructure/entities/user-role.entity';
import { UserService } from './user.service';

describe('UserService bank account change', () => {
  const userId = 'user-1';
  const activeId = 'bank-active';
  const pendingId = 'bank-pending';
  let userRepository: { findOne: jest.Mock };
  let profileRepository: { findOne: jest.Mock };
  let bankAccountRepository: {
    findOne: jest.Mock;
    find: jest.Mock;
    create: jest.Mock;
    save: jest.Mock;
    createQueryBuilder: jest.Mock;
  };
  let banksService: { findActiveByCode: jest.Mock };
  let roleRepository: { count: jest.Mock };
  let service: UserService;

  beforeEach(async () => {
    userRepository = {
      findOne: jest.fn().mockResolvedValue({
        id: userId,
        status: UserStatus.ACTIVE,
      }),
    };
    profileRepository = {
      findOne: jest.fn().mockResolvedValue({ name: '김브릿' }),
    };
    bankAccountRepository = {
      findOne: jest.fn(),
      find: jest.fn(),
      create: jest.fn((row) => row),
      save: jest.fn(async (row) => ({
        id: pendingId,
        ...row,
      })),
      createQueryBuilder: jest.fn(),
    };
    roleRepository = { count: jest.fn().mockResolvedValue(0) };
    banksService = {
      findActiveByCode: jest.fn().mockResolvedValue({ code: '090' }),
    };

    const module = await Test.createTestingModule({
      providers: [
        UserService,
        { provide: DataSource, useValue: {} },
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
        { provide: BanksService, useValue: banksService },
        { provide: AuthService, useValue: {} },
        { provide: AuditLogService, useValue: {} },
        { provide: getRepositoryToken(UserEntity), useValue: userRepository },
        {
          provide: getRepositoryToken(UserProfileEntity),
          useValue: profileRepository,
        },
        {
          provide: getRepositoryToken(UserRoleEntity),
          useValue: roleRepository,
        },
        {
          provide: getRepositoryToken(UserBankAccountEntity),
          useValue: bankAccountRepository,
        },
      ],
    }).compile();

    service = module.get(UserService);
    jest.spyOn(service, 'verifyTransactionPin').mockResolvedValue(undefined);
  });

  describe('requestBankAccountChange', () => {
    it('ACTIVE 계좌를 유지한 채 PENDING 신청을 만든다', async () => {
      bankAccountRepository.findOne
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({
          id: activeId,
          status: UserBankAccountStatus.ACTIVE,
        });

      const result = await service.requestBankAccountChange(userId, {
        pin: '123456',
        bankCode: '090',
        accountNumber: '123456789012',
      });

      expect(result.status).toBe(UserBankAccountStatus.PENDING_APPROVAL);
      expect(result.bankCode).toBe('090');
      expect(bankAccountRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({
          replacesBankAccountId: activeId,
          holderName: '김브릿',
          status: UserBankAccountStatus.PENDING_APPROVAL,
        }),
      );
      expect(service.verifyTransactionPin).toHaveBeenCalledWith(
        userId,
        '123456',
      );
    });

    it('이미 PENDING이면 BANK_ACCOUNT_CHANGE_PENDING', async () => {
      bankAccountRepository.findOne.mockResolvedValue({
        id: 'pending',
        status: UserBankAccountStatus.PENDING_APPROVAL,
      });

      await expect(
        service.requestBankAccountChange(userId, {
          pin: '123456',
          bankCode: '090',
          accountNumber: '123456789012',
        }),
      ).rejects.toBeInstanceOf(ConflictException);
      await expect(
        service.requestBankAccountChange(userId, {
          pin: '123456',
          bankCode: '090',
          accountNumber: '123456789012',
        }),
      ).rejects.toMatchObject({
        response: { code: 'BANK_ACCOUNT_CHANGE_PENDING' },
      });
    });

    it('PIN 실패를 그대로 전달한다', async () => {
      jest
        .spyOn(service, 'verifyTransactionPin')
        .mockRejectedValue(AuthDomainException.pinIncorrect(2));

      await expect(
        service.requestBankAccountChange(userId, {
          pin: '000000',
          bankCode: '090',
          accountNumber: '123456789012',
        }),
      ).rejects.toMatchObject({
        response: { code: 'PIN_INCORRECT' },
      });
    });
  });

  describe('approveBankAccountChange / rejectBankAccountChange', () => {
    it('승인 시 새 ACTIVE · 이전 RETIRED', async () => {
      const previous = {
        id: activeId,
        userId,
        status: UserBankAccountStatus.ACTIVE,
        retiredAt: null as Date | null,
      };
      const pending = {
        id: pendingId,
        userId,
        status: UserBankAccountStatus.PENDING_APPROVAL,
        replacesBankAccountId: activeId,
        reviewedAt: null,
        reviewedByUserId: null,
        activatedAt: null,
        rejectionReason: null,
      };
      const bankSave = jest.fn(async (row: unknown) => row);
      const reviewSave = jest.fn(async (row: unknown) => row);
      const reviewCreate = jest.fn((row: unknown) => row);

      const moduleTx = {
        getRepository: (entity: unknown) => {
          if (entity === UserEntity) {
            return {
              findOne: jest.fn().mockResolvedValue({
                id: userId,
                status: UserStatus.ACTIVE,
              }),
            };
          }
          if (entity === UserBankAccountEntity) {
            return {
              findOne: jest
                .fn()
                .mockResolvedValueOnce(pending)
                .mockResolvedValueOnce(previous),
              save: bankSave,
            };
          }
          return { create: reviewCreate, save: reviewSave };
        },
      };

      (service as unknown as { dataSource: DataSource }).dataSource = {
        transaction: jest.fn(async (work: (m: unknown) => unknown) =>
          work(moduleTx),
        ),
      } as unknown as DataSource;

      const result = await service.approveBankAccountChange(
        'admin-1',
        userId,
        pendingId,
      );

      expect(result.status).toBe(UserBankAccountStatus.ACTIVE);
      expect(result.previousAccountStatus).toBe(UserBankAccountStatus.RETIRED);
      expect(previous.status).toBe(UserBankAccountStatus.RETIRED);
      expect(pending.status).toBe(UserBankAccountStatus.ACTIVE);
      expect(reviewSave).toHaveBeenCalled();
    });

    it('거절 시 REJECTED · 이전 ACTIVE 유지', async () => {
      const pending = {
        id: pendingId,
        userId,
        status: UserBankAccountStatus.PENDING_APPROVAL,
        replacesBankAccountId: activeId,
        reviewedAt: null,
        reviewedByUserId: null,
        rejectionReason: null,
      };
      const bankSave = jest.fn(async (row: unknown) => row);
      const moduleTx = {
        getRepository: (entity: unknown) => {
          if (entity === UserBankAccountEntity) {
            return {
              findOne: jest.fn().mockResolvedValue(pending),
              save: bankSave,
            };
          }
          return {
            create: jest.fn((row: unknown) => row),
            save: jest.fn(async (row: unknown) => row),
          };
        },
      };

      (service as unknown as { dataSource: DataSource }).dataSource = {
        transaction: jest.fn(async (work: (m: unknown) => unknown) =>
          work(moduleTx),
        ),
      } as unknown as DataSource;

      const result = await service.rejectBankAccountChange(
        'admin-1',
        userId,
        pendingId,
        { reason: '예금주 불일치' },
      );

      expect(result.status).toBe(UserBankAccountStatus.REJECTED);
      expect(pending.rejectionReason).toBe('예금주 불일치');
    });

    it('빈 반려 사유는 거절', async () => {
      await expect(
        service.rejectBankAccountChange('admin-1', userId, pendingId, {
          reason: '   ',
        }),
      ).rejects.toEqual(
        UserBankAccountDomainException.rejectionReasonRequired(),
      );
    });
  });

  describe('listAdminBankAccountReviews', () => {
    it('replaces 있는 PENDING만 목록에 넣고 ACTIVE 요약을 붙인다', async () => {
      const testKey = '0123456789abcdef0123456789abcdef';
      const pendingRow = {
        id: pendingId,
        userId,
        bankCode: '090',
        accountNumberEncrypted: encryptAccountNumber('3333019012', testKey),
        accountNumberMasked: '****9012',
        holderName: '김브릿',
        replacesBankAccountId: activeId,
        requestedAt: new Date('2026-11-25T01:00:00.000Z'),
        user: {
          loginId: 'brituser',
          profile: { name: '김브릿', nickname: '브릿' },
        },
        bank: { name: '카카오뱅크' },
      };
      const activeRow = {
        id: activeId,
        userId,
        bankCode: '004',
        accountNumberEncrypted: encryptAccountNumber('12345671111', testKey),
        accountNumberMasked: '****1111',
        holderName: '김브릿',
        status: UserBankAccountStatus.ACTIVE,
        replacesBankAccountId: null,
        requestedAt: new Date('2026-01-01T00:00:00.000Z'),
        bank: { name: '국민' },
      };

      const qb = {
        innerJoinAndSelect: jest.fn().mockReturnThis(),
        leftJoinAndSelect: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        addOrderBy: jest.fn().mockReturnThis(),
        skip: jest.fn().mockReturnThis(),
        take: jest.fn().mockReturnThis(),
        getManyAndCount: jest.fn().mockResolvedValue([[pendingRow], 1]),
      };
      bankAccountRepository.createQueryBuilder = jest.fn(() => qb);
      bankAccountRepository.find = jest.fn().mockResolvedValue([activeRow]);

      const result = await service.listAdminBankAccountReviews({
        page: 1,
        size: 20,
      });

      expect(qb.andWhere).toHaveBeenCalledWith(
        'account.replacesBankAccountId IS NOT NULL',
      );
      expect(result.pagination.totalItems).toBe(1);
      expect(result.items[0]).toMatchObject({
        userId,
        bankAccountId: pendingId,
        bankName: '카카오뱅크',
        // 관리자 응답은 전체 계좌번호를 함께 준다
        accountNumber: '3333019012',
        accountNumberMasked: '****9012',
        replacesBankAccountId: activeId,
        activeBankAccount: expect.objectContaining({
          id: activeId,
          bankName: '국민',
          accountNumber: '12345671111',
        }),
      });
    });
  });

  describe('getMe 권한', () => {
    beforeEach(() => {
      userRepository.findOne.mockResolvedValue({
        id: userId,
        loginId: 'brit01',
        status: UserStatus.ACTIVE,
        profile: { name: '김브릿', nickname: null },
      });
    });

    it('계좌 변경 심사 중에도 기존 ACTIVE 계좌로 거래할 수 있다', async () => {
      bankAccountRepository.findOne
        .mockResolvedValueOnce({
          id: pendingId,
          status: UserBankAccountStatus.PENDING_APPROVAL,
        })
        .mockResolvedValueOnce({
          id: activeId,
          status: UserBankAccountStatus.ACTIVE,
        });

      const me = await service.getMe(userId);

      expect(me.permissions).toEqual({
        canTrade: true,
        canUsePartnerExchange: true,
      });
      expect(me.bankAccount.status).toBe(UserBankAccountStatus.ACTIVE);
      expect(me.nextAction).toBe('NONE');
    });

    it('계좌 변경이 거절돼도 기존 ACTIVE 계좌가 있으면 NONE', async () => {
      bankAccountRepository.findOne
        .mockResolvedValueOnce({
          id: pendingId,
          status: UserBankAccountStatus.REJECTED,
        })
        .mockResolvedValueOnce({
          id: activeId,
          status: UserBankAccountStatus.ACTIVE,
        });

      const me = await service.getMe(userId);

      expect(me.permissions.canTrade).toBe(true);
      expect(me.nextAction).toBe('NONE');
    });

    it('ACTIVE 계좌가 없으면 거래할 수 없다', async () => {
      bankAccountRepository.findOne
        .mockResolvedValueOnce({
          id: pendingId,
          status: UserBankAccountStatus.PENDING_APPROVAL,
        })
        .mockResolvedValueOnce(null);

      const me = await service.getMe(userId);

      expect(me.permissions.canTrade).toBe(false);
      expect(me.nextAction).toBe('WAIT_FOR_APPROVAL');
    });

    it('관리자 역할이 있으면 거래할 수 없다 (ADMIN_P2P_NOT_ALLOWED와 같은 기준)', async () => {
      bankAccountRepository.findOne.mockResolvedValueOnce({
        id: activeId,
        status: UserBankAccountStatus.ACTIVE,
      });
      roleRepository.count.mockResolvedValueOnce(1);

      const me = await service.getMe(userId);

      expect(me.permissions.canTrade).toBe(false);
      expect(me.nextAction).toBe('NONE');
    });

    it('정지된 사용자는 ACTIVE 계좌가 있어도 거래할 수 없다', async () => {
      userRepository.findOne.mockResolvedValue({
        id: userId,
        loginId: 'brit01',
        status: UserStatus.SUSPENDED,
        profile: { name: '김브릿', nickname: null },
      });
      bankAccountRepository.findOne.mockResolvedValueOnce({
        id: activeId,
        status: UserBankAccountStatus.ACTIVE,
      });

      const me = await service.getMe(userId);

      expect(me.permissions.canTrade).toBe(false);
    });
  });
});
