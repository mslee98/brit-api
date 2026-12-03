import { BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

import { BanksService } from '../banks/banks.service';
import { NotificationService } from '../notifications/notification.service';
import { UserService } from '../users/user.service';
import { AuthService } from './auth.service';
import { AuthDomainException } from './exceptions/auth.exceptions';
import { UserSessionEntity } from './infrastructure/entities/user-session.entity';

describe('AuthService.changeTransactionPin', () => {
  const userId = 'user-1';
  let userService: {
    verifyTransactionPin: jest.Mock;
    updatePinHash: jest.Mock;
  };
  let configService: { getOrThrow: jest.Mock };
  let service: AuthService;

  beforeEach(async () => {
    userService = {
      verifyTransactionPin: jest.fn().mockResolvedValue(undefined),
      updatePinHash: jest.fn().mockResolvedValue(undefined),
    };
    configService = {
      getOrThrow: jest.fn((key: string) => {
        if (key === 'TRANSACTION_PIN_PEPPER') return 'test-pepper';
        throw new Error(`missing ${key}`);
      }),
    };

    const module = await Test.createTestingModule({
      providers: [
        AuthService,
        { provide: DataSource, useValue: {} },
        { provide: ConfigService, useValue: configService },
        { provide: JwtService, useValue: {} },
        { provide: UserService, useValue: userService },
        { provide: BanksService, useValue: {} },
        { provide: NotificationService, useValue: {} },
        {
          provide: getRepositoryToken(UserSessionEntity),
          useValue: {},
        },
      ],
    }).compile();

    service = module.get(AuthService);
  });

  it('현재 PIN이 맞으면 해시를 갱신한다', async () => {
    const result = await service.changeTransactionPin(userId, {
      currentPin: '123456',
      newPin: '654321',
    });

    expect(result).toEqual({ success: true });
    expect(userService.verifyTransactionPin).toHaveBeenCalledWith(
      userId,
      '123456',
    );
    expect(userService.updatePinHash).toHaveBeenCalledWith(
      userId,
      expect.any(String),
    );
  });

  it('현재 PIN이 틀리면 PIN_INCORRECT를 그대로 전달한다', async () => {
    userService.verifyTransactionPin.mockRejectedValue(
      AuthDomainException.pinIncorrect(3),
    );

    await expect(
      service.changeTransactionPin(userId, {
        currentPin: '111111',
        newPin: '654321',
      }),
    ).rejects.toMatchObject({
      response: { code: 'PIN_INCORRECT' },
    });
    expect(userService.updatePinHash).not.toHaveBeenCalled();
  });

  it('현재와 새 PIN이 같으면 INVALID_PIN', async () => {
    await expect(
      service.changeTransactionPin(userId, {
        currentPin: '123456',
        newPin: '123456',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.changeTransactionPin(userId, {
        currentPin: '123456',
        newPin: '123456',
      }),
    ).rejects.toMatchObject({
      response: { code: 'INVALID_PIN' },
    });
    expect(userService.verifyTransactionPin).not.toHaveBeenCalled();
  });

  it('형식이 아니면 INVALID_PIN', async () => {
    await expect(
      service.changeTransactionPin(userId, {
        currentPin: '12345',
        newPin: '654321',
      }),
    ).rejects.toMatchObject({
      response: { code: 'INVALID_PIN' },
    });
  });
});
