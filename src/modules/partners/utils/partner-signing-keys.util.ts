import type { Repository } from 'typeorm';

import { decryptAccountNumber } from '../../../common/utils/account-crypto.util';
import { PartnerClientSecretStatus } from '../domain/enums/partner-client-secret-status.enum';
import { PartnerClientSecretType } from '../domain/enums/partner-client-secret-type.enum';
import { PartnerClientSecretEntity } from '../infrastructure/entities/partner-client-secret.entity';

export type PartnerSigningKey = { keyId: string; secret: string };

/** current = 가장 최근 키, previous = 회전 유예 중인 직전 키 (없으면 null) */
export type PartnerSigningKeys = {
  current: PartnerSigningKey;
  previous: PartnerSigningKey | null;
};

/** ACTIVE이고 유예 만료(expiresAt)가 지나지 않은 키만 쓸 수 있다. */
export function isPartnerSecretUsable(
  secret: Pick<PartnerClientSecretEntity, 'status' | 'expiresAt'>,
  now: Date = new Date(),
): boolean {
  if (secret.status !== PartnerClientSecretStatus.ACTIVE) return false;
  return !secret.expiresAt || secret.expiresAt.getTime() > now.getTime();
}

/**
 * Brit이 업체로 보내는 요청(Webhook·Operations)에 서명할 키를 고른다.
 * 회전 유예 중이면 직전 키도 함께 돌려줘서 병행 서명할 수 있게 한다.
 */
export async function loadPartnerSigningKeys(
  secretRepository: Repository<PartnerClientSecretEntity>,
  input: {
    partnerClientId: string;
    secretType:
      | PartnerClientSecretType.WEBHOOK_SECRET
      | PartnerClientSecretType.OPERATIONS_SIGNING_SECRET;
    encryptionKey: string;
    now?: Date;
  },
): Promise<PartnerSigningKeys | null> {
  const now = input.now ?? new Date();
  const rows = await secretRepository.find({
    where: {
      partnerClientId: input.partnerClientId,
      secretType: input.secretType,
      status: PartnerClientSecretStatus.ACTIVE,
    },
    order: { createdAt: 'DESC' },
  });
  const usable = rows.filter(
    (row) => row.secretEncrypted && isPartnerSecretUsable(row, now),
  );
  if (usable.length === 0) {
    return null;
  }
  const toKey = (row: PartnerClientSecretEntity): PartnerSigningKey => ({
    keyId: row.id,
    secret: decryptAccountNumber(row.secretEncrypted!, input.encryptionKey),
  });
  return {
    current: toKey(usable[0]),
    previous: usable[1] ? toKey(usable[1]) : null,
  };
}
