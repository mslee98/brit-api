import { encryptAccountNumber } from '../../../common/utils/account-crypto.util';
import { PartnerClientSecretStatus } from '../domain/enums/partner-client-secret-status.enum';
import { PartnerClientSecretType } from '../domain/enums/partner-client-secret-type.enum';
import {
  isPartnerSecretUsable,
  loadPartnerSigningKeys,
} from './partner-signing-keys.util';

const ENCRYPTION_KEY = 'signing-keys-test-key-32bytes!!!';
const now = new Date('2026-12-10T00:00:00.000Z');

function row(input: {
  id: string;
  secret: string;
  createdAt: string;
  expiresAt?: string | null;
  status?: PartnerClientSecretStatus;
}) {
  return {
    id: input.id,
    status: input.status ?? PartnerClientSecretStatus.ACTIVE,
    expiresAt: input.expiresAt ? new Date(input.expiresAt) : null,
    createdAt: new Date(input.createdAt),
    secretEncrypted: encryptAccountNumber(input.secret, ENCRYPTION_KEY),
  };
}

function repoOf(rows: ReturnType<typeof row>[]) {
  return {
    find: jest
      .fn()
      .mockResolvedValue(
        [...rows].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()),
      ),
  };
}

describe('partner-signing-keys.util (키 회전 유예)', () => {
  it('ACTIVE이고 유예 만료 전이면 쓸 수 있고, 만료·REVOKED면 못 쓴다', () => {
    expect(
      isPartnerSecretUsable(
        { status: PartnerClientSecretStatus.ACTIVE, expiresAt: null },
        now,
      ),
    ).toBe(true);
    expect(
      isPartnerSecretUsable(
        {
          status: PartnerClientSecretStatus.ACTIVE,
          expiresAt: new Date('2026-12-10T01:00:00.000Z'),
        },
        now,
      ),
    ).toBe(true);
    expect(
      isPartnerSecretUsable(
        {
          status: PartnerClientSecretStatus.ACTIVE,
          expiresAt: new Date('2026-12-09T23:59:59.000Z'),
        },
        now,
      ),
    ).toBe(false);
    expect(
      isPartnerSecretUsable(
        { status: PartnerClientSecretStatus.REVOKED, expiresAt: null },
        now,
      ),
    ).toBe(false);
  });

  it('회전 직후: 새 키가 current, 유예 중인 이전 키가 previous', async () => {
    const repo = repoOf([
      row({
        id: 'old',
        secret: 'old-secret',
        createdAt: '2026-12-01T00:00:00.000Z',
        expiresAt: '2026-12-10T12:00:00.000Z',
      }),
      row({
        id: 'new',
        secret: 'new-secret',
        createdAt: '2026-12-09T12:00:00.000Z',
      }),
    ]);

    const keys = await loadPartnerSigningKeys(repo as never, {
      partnerClientId: 'client-1',
      secretType: PartnerClientSecretType.WEBHOOK_SECRET,
      encryptionKey: ENCRYPTION_KEY,
      now,
    });

    expect(keys).toEqual({
      current: { keyId: 'new', secret: 'new-secret' },
      previous: { keyId: 'old', secret: 'old-secret' },
    });
  });

  it('유예가 지난 이전 키는 병행 서명하지 않는다', async () => {
    const repo = repoOf([
      row({
        id: 'old',
        secret: 'old-secret',
        createdAt: '2026-12-01T00:00:00.000Z',
        expiresAt: '2026-12-09T00:00:00.000Z',
      }),
      row({
        id: 'new',
        secret: 'new-secret',
        createdAt: '2026-12-08T00:00:00.000Z',
      }),
    ]);

    const keys = await loadPartnerSigningKeys(repo as never, {
      partnerClientId: 'client-1',
      secretType: PartnerClientSecretType.OPERATIONS_SIGNING_SECRET,
      encryptionKey: ENCRYPTION_KEY,
      now,
    });

    expect(keys?.current.keyId).toBe('new');
    expect(keys?.previous).toBeNull();
  });

  it('쓸 수 있는 키가 없으면 null', async () => {
    const keys = await loadPartnerSigningKeys(repoOf([]) as never, {
      partnerClientId: 'client-1',
      secretType: PartnerClientSecretType.WEBHOOK_SECRET,
      encryptionKey: ENCRYPTION_KEY,
      now,
    });
    expect(keys).toBeNull();
  });
});
