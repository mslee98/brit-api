import type { DataSource } from 'typeorm';

import { PARTNER_SECRET_ROTATION_GRACE_MS } from './domain/constants/partner-secret-rotation.constants';
import { PartnerClientEnvironment } from './domain/enums/partner-client-environment.enum';
import { PartnerClientSecretStatus } from './domain/enums/partner-client-secret-status.enum';
import { PartnerClientSecretType } from './domain/enums/partner-client-secret-type.enum';
import { PartnerClientStatus } from './domain/enums/partner-client-status.enum';
import { PartnerClientType } from './domain/enums/partner-client-type.enum';
import { PartnerClientSecretEntity } from './infrastructure/entities/partner-client-secret.entity';
import { PartnerClientEntity } from './infrastructure/entities/partner-client.entity';
import { PartnerClientsService } from './partner-clients.service';

type SecretRow = {
  id: string;
  secretType: PartnerClientSecretType;
  status: PartnerClientSecretStatus;
  expiresAt: Date | null;
  revokedAt: Date | null;
};

describe('PartnerClientsService 키 회전 유예', () => {
  const partnerId = 'partner-1';
  const client = {
    id: 'client-1',
    partnerId,
    clientId: 'shop_prod_1',
    clientType: PartnerClientType.SERVER,
    environment: PartnerClientEnvironment.PRODUCTION,
    status: PartnerClientStatus.ACTIVE,
    name: 'Shop',
    webhookUrl: 'https://shop.example/hooks',
    operationsBaseUrl: null,
    scopes: [],
    origins: [],
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  function build(secrets: SecretRow[]) {
    const secretRepo = {
      find: jest.fn(({ where }: { where: Partial<SecretRow> }) =>
        Promise.resolve(
          secrets.filter(
            (s) =>
              s.secretType === where.secretType && s.status === where.status,
          ),
        ),
      ),
      save: jest.fn((row: SecretRow) => Promise.resolve(row)),
      create: jest.fn((row: Partial<SecretRow>) => row),
    };
    const clientRepo = { findOne: jest.fn().mockResolvedValue(client) };
    const manager = {
      getRepository: (entity: unknown) =>
        entity === PartnerClientEntity
          ? clientRepo
          : entity === PartnerClientSecretEntity
            ? secretRepo
            : {},
    };
    const dataSource = {
      transaction: (cb: (m: typeof manager) => Promise<unknown>) => cb(manager),
    } as unknown as DataSource;
    const service = new PartnerClientsService(
      {} as never,
      {} as never,
      {} as never,
      { writeInTransaction: jest.fn() } as never,
      dataSource,
      { getOrThrow: jest.fn().mockReturnValue('0'.repeat(64)) } as never,
    );
    return { service, secretRepo };
  }

  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-10T00:00:00.000Z'));
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('API Secret 회전: 이전 키는 폐기하지 않고 24시간 유예 만료를 건다', async () => {
    const old: SecretRow = {
      id: 'old',
      secretType: PartnerClientSecretType.API_SECRET,
      status: PartnerClientSecretStatus.ACTIVE,
      expiresAt: null,
      revokedAt: null,
    };
    const { service } = build([old]);

    const result = await service.rotateApiSecret(
      'admin-1',
      partnerId,
      client.id,
      '정기 회전',
      null,
    );

    const graceEndsAt = new Date(Date.now() + PARTNER_SECRET_ROTATION_GRACE_MS);
    expect(old.status).toBe(PartnerClientSecretStatus.ACTIVE);
    expect(old.expiresAt).toEqual(graceEndsAt);
    expect(result.previousKeyExpiresAt).toBe(graceEndsAt.toISOString());
    expect(result.apiSecretPlaintext).toMatch(/^brt_/);
  });

  it('이미 유예 중인 키는 더 늦추지 않고, 유예가 지난 키는 REVOKED로 정리한다', async () => {
    const inGrace: SecretRow = {
      id: 'in-grace',
      secretType: PartnerClientSecretType.WEBHOOK_SECRET,
      status: PartnerClientSecretStatus.ACTIVE,
      expiresAt: new Date('2026-12-10T03:00:00.000Z'),
      revokedAt: null,
    };
    const expired: SecretRow = {
      id: 'expired',
      secretType: PartnerClientSecretType.WEBHOOK_SECRET,
      status: PartnerClientSecretStatus.ACTIVE,
      expiresAt: new Date('2026-12-09T00:00:00.000Z'),
      revokedAt: null,
    };
    const current: SecretRow = {
      id: 'current',
      secretType: PartnerClientSecretType.WEBHOOK_SECRET,
      status: PartnerClientSecretStatus.ACTIVE,
      expiresAt: null,
      revokedAt: null,
    };
    const { service } = build([inGrace, expired, current]);

    const result = await service.rotateWebhookSecret(
      'admin-1',
      partnerId,
      client.id,
      '도메인 이전',
      null,
    );

    expect(inGrace.expiresAt).toEqual(new Date('2026-12-10T03:00:00.000Z'));
    expect(expired.status).toBe(PartnerClientSecretStatus.REVOKED);
    expect(current.expiresAt).toEqual(
      new Date(Date.now() + PARTNER_SECRET_ROTATION_GRACE_MS),
    );
    expect(result.webhookSecretPlaintext).toMatch(/^brt_/);
    expect(result.previousKeyExpiresAt).toBe(
      new Date(Date.now() + PARTNER_SECRET_ROTATION_GRACE_MS).toISOString(),
    );
  });
});
