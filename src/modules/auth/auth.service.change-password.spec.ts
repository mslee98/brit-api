import { BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

import { hashSecret } from '../../common/utils/password.util';
import { BanksService } from '../banks/banks.service';
import { NotificationService } from '../notifications/notification.service';
import { UserService } from '../users/user.service';
import { AuthService } from './auth.service';
import { UserSessionEntity } from './infrastructure/entities/user-session.entity';

describe('AuthService.changePassword', () => {
  const userId = 'user-1';
  const sessionId = 'session-current';
  let userService: {
    findById: jest.Mock;
    updatePasswordHash: jest.Mock;
  };
  let sessionExecute: jest.Mock;
  let service: AuthService;

  beforeEach(async () => {
    userService = {
      findById: jest.fn(),
      updatePasswordHash: jest.fn().mockResolvedValue(undefined),
    };
    sessionExecute = jest.fn().mockResolvedValue({ affected: 1 });

    const module = await Test.createTestingModule({
      providers: [
        AuthService,
        { provide: DataSource, useValue: {} },
        { provide: ConfigService, useValue: { getOrThrow: jest.fn() } },
        { provide: JwtService, useValue: {} },
        { provide: UserService, useValue: userService },
        { provide: BanksService, useValue: {} },
        { provide: NotificationService, useValue: {} },
        {
          provide: getRepositoryToken(UserSessionEntity),
          useValue: {
            createQueryBuilder: () => ({
              update: () => ({
                set: () => ({
                  where: () => ({
                    andWhere: () => ({
                      andWhere: () => ({
                        execute: sessionExecute,
                      }),
                    }),
                  }),
                }),
              }),
            }),
          },
        },
      ],
    }).compile();

    service = module.get(AuthService);
  });

  it('현재 비밀번호가 맞으면 해시 갱신 후 다른 세션을 종료한다', async () => {
    const passwordHash = await hashSecret('OldPass12');
    userService.findById.mockResolvedValue({ id: userId, passwordHash });

    const result = await service.changePassword(userId, sessionId, {
      currentPassword: 'OldPass12',
      newPassword: 'NewPass34',
    });

    expect(result).toEqual({ success: true });
    expect(userService.updatePasswordHash).toHaveBeenCalledWith(
      userId,
      expect.any(String),
    );
    const nextHash = userService.updatePasswordHash.mock.calls[0][1] as string;
    expect(nextHash).not.toBe(passwordHash);
    expect(sessionExecute).toHaveBeenCalled();
  });

  it('현재 비밀번호가 틀리면 PASSWORD_INCORRECT', async () => {
    const passwordHash = await hashSecret('OldPass12');
    userService.findById.mockResolvedValue({ id: userId, passwordHash });

    await expect(
      service.changePassword(userId, sessionId, {
        currentPassword: 'WrongPass1',
        newPassword: 'NewPass34',
      }),
    ).rejects.toMatchObject({
      response: { code: 'PASSWORD_INCORRECT' },
    });
    expect(userService.updatePasswordHash).not.toHaveBeenCalled();
    expect(sessionExecute).not.toHaveBeenCalled();
  });

  it('새 비밀번호가 현재와 같으면 SAME_PASSWORD', async () => {
    await expect(
      service.changePassword(userId, sessionId, {
        currentPassword: 'SamePass1',
        newPassword: 'SamePass1',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.changePassword(userId, sessionId, {
        currentPassword: 'SamePass1',
        newPassword: 'SamePass1',
      }),
    ).rejects.toMatchObject({
      response: { code: 'SAME_PASSWORD' },
    });
    expect(userService.findById).not.toHaveBeenCalled();
  });

  it('규칙 미달 새 비밀번호는 INVALID_PASSWORD', async () => {
    await expect(
      service.changePassword(userId, sessionId, {
        currentPassword: 'OldPass12',
        newPassword: 'onlyletters',
      }),
    ).rejects.toMatchObject({
      response: { code: 'INVALID_PASSWORD' },
    });
  });
});
