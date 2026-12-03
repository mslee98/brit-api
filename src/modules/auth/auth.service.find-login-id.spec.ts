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
import { maskLoginId } from './utils/mask-login-id.util';

describe('AuthService.findLoginId', () => {
  const encryptionKey = '0123456789abcdef0123456789abcdef';
  let userService: {
    findUserForLoginIdLookup: jest.Mock;
    getBankAccountEncryptedForLookup: jest.Mock;
  };
  let service: AuthService;

  beforeEach(async () => {
    userService = {
      findUserForLoginIdLookup: jest.fn(),
      getBankAccountEncryptedForLookup: jest.fn(),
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

  const dto = {
    phone: '01012345678',
    accountNumberLast4: '9012',
    name: '김브릿',
    birthDate: '1990-01-01',
  };

  it('일치하면 마스킹된 loginId를 반환한다', async () => {
    userService.findUserForLoginIdLookup.mockResolvedValue({
      id: 'user-1',
      loginId: 'brit_user01',
    });
    userService.getBankAccountEncryptedForLookup.mockResolvedValue(
      encryptAccountNumber('123456789012', encryptionKey),
    );

    const result = await service.findLoginId(dto);

    expect(result).toEqual({ loginIdMasked: 'br***01' });
    expect(userService.findUserForLoginIdLookup).toHaveBeenCalledWith(
      '+821012345678',
      '김브릿',
      '1990-01-01',
    );
  });

  it('후보 없으면 LOGIN_ID_LOOKUP_FAILED', async () => {
    userService.findUserForLoginIdLookup.mockResolvedValue(null);

    await expect(service.findLoginId(dto)).rejects.toMatchObject({
      response: { code: 'LOGIN_ID_LOOKUP_FAILED' },
    });
  });

  it('계좌 끝 4자리가 다르면 LOGIN_ID_LOOKUP_FAILED', async () => {
    userService.findUserForLoginIdLookup.mockResolvedValue({
      id: 'user-1',
      loginId: 'brit_user01',
    });
    userService.getBankAccountEncryptedForLookup.mockResolvedValue(
      encryptAccountNumber('123456789099', encryptionKey),
    );

    await expect(service.findLoginId(dto)).rejects.toMatchObject({
      response: { code: 'LOGIN_ID_LOOKUP_FAILED' },
    });
  });
});

describe('maskLoginId', () => {
  it('앞2 뒤2를 남긴다', () => {
    expect(maskLoginId('brit_user01')).toBe('br***01');
  });

  it('짧은 아이디는 ****', () => {
    expect(maskLoginId('ab')).toBe('****');
  });
});
