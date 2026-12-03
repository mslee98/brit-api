import { BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

import { encryptAccountNumber } from '../../common/utils/account-crypto.util';
import { BanksService } from '../banks/banks.service';
import { NotificationService } from '../notifications/notification.service';
import { UserService } from '../users/user.service';
import { AuthService } from './auth.service';
import { UserSessionEntity } from './infrastructure/entities/user-session.entity';

describe('AuthService.resetTransactionPin', () => {
  const encryptionKey = '0123456789abcdef0123456789abcdef';
  const userId = 'user-1';
  const dto = {
    phone: '01012345678',
    accountNumberLast4: '9012',
    name: '김브릿',
    birthDate: '1990-01-01',
    newPin: '654321',
  };

  let userService: {
    findUserForLoginIdLookup: jest.Mock;
    getBankAccountEncryptedForLookup: jest.Mock;
    updatePinHash: jest.Mock;
  };
  let service: AuthService;

  beforeEach(async () => {
    userService = {
      findUserForLoginIdLookup: jest.fn(),
      getBankAccountEncryptedForLookup: jest.fn(),
      updatePinHash: jest.fn().mockResolvedValue(undefined),
    };

    const module = await Test.createTestingModule({
      providers: [
        AuthService,
        { provide: DataSource, useValue: {} },
        {
          provide: ConfigService,
          useValue: {
            getOrThrow: jest.fn((key: string) => {
              if (key === 'ACCOUNT_ENCRYPTION_KEY') return encryptionKey;
              if (key === 'TRANSACTION_PIN_PEPPER') return 'test-pepper';
              throw new Error(key);
            }),
          },
        },
        { provide: JwtService, useValue: {} },
        { provide: UserService, useValue: userService },
        { provide: BanksService, useValue: {} },
        { provide: NotificationService, useValue: {} },
        { provide: getRepositoryToken(UserSessionEntity), useValue: {} },
      ],
    }).compile();

    service = module.get(AuthService);
  });

  function mockMatchingIdentity(id = userId) {
    userService.findUserForLoginIdLookup.mockResolvedValue({
      id,
      loginId: 'brit_user01',
    });
    userService.getBankAccountEncryptedForLookup.mockResolvedValue(
      encryptAccountNumber('123456789012', encryptionKey),
    );
  }

  it('verifyPinResetIdentity — 세션 유저와 신원이 일치하면 verified', async () => {
    mockMatchingIdentity();
    await expect(service.verifyPinResetIdentity(userId, dto)).resolves.toEqual({
      verified: true,
    });
  });

  it('verifyPinResetIdentity — 다른 유저 신원이면 PIN_RESET_FAILED', async () => {
    mockMatchingIdentity('user-other');
    await expect(
      service.verifyPinResetIdentity(userId, dto),
    ).rejects.toMatchObject({
      response: { code: 'PIN_RESET_FAILED' },
    });
  });

  it('verifyPinResetIdentity — 계좌 끝4 불일치면 PIN_RESET_FAILED', async () => {
    userService.findUserForLoginIdLookup.mockResolvedValue({
      id: userId,
      loginId: 'brit_user01',
    });
    userService.getBankAccountEncryptedForLookup.mockResolvedValue(
      encryptAccountNumber('123456789099', encryptionKey),
    );
    await expect(
      service.verifyPinResetIdentity(userId, {
        ...dto,
        accountNumberLast4: '9012',
      }),
    ).rejects.toMatchObject({
      response: { code: 'PIN_RESET_FAILED' },
    });
  });

  it('resetTransactionPin — 신원 일치 시 해시를 갱신한다', async () => {
    mockMatchingIdentity();
    const result = await service.resetTransactionPin(userId, dto);
    expect(result).toEqual({ success: true });
    expect(userService.updatePinHash).toHaveBeenCalledWith(
      userId,
      expect.any(String),
    );
  });

  it('resetTransactionPin — 세션 유저 불일치면 PIN_RESET_FAILED', async () => {
    mockMatchingIdentity('user-other');
    await expect(
      service.resetTransactionPin(userId, dto),
    ).rejects.toMatchObject({
      response: { code: 'PIN_RESET_FAILED' },
    });
    expect(userService.updatePinHash).not.toHaveBeenCalled();
  });

  it('resetTransactionPin — newPin 형식이 아니면 INVALID_PIN', async () => {
    await expect(
      service.resetTransactionPin(userId, { ...dto, newPin: '12345' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.resetTransactionPin(userId, { ...dto, newPin: '12345' }),
    ).rejects.toMatchObject({
      response: { code: 'INVALID_PIN' },
    });
    expect(userService.findUserForLoginIdLookup).not.toHaveBeenCalled();
  });
});
