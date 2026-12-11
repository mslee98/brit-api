import { randomBytes } from 'crypto';
import { EntityManager } from 'typeorm';

import { toKstDateString } from '../../../common/utils/kst-range.util';
import {
  PartnerSettlementEntityType,
  PartnerSettlementEventAction,
} from '../domain/enums/partner-settlement-event.enum';
import { PartnerSettlementEventEntity } from '../infrastructure/entities/partner-settlement-event.entity';

export type SettlementEventInput = {
  partnerId: string;
  entityType: PartnerSettlementEntityType;
  entityId: string;
  action: PartnerSettlementEventAction;
  fromStatus?: string | null;
  toStatus?: string | null;
  beforeData?: Record<string, unknown> | null;
  afterData?: Record<string, unknown> | null;
  reason?: string | null;
  actorUserId: string | null;
  ipAddress?: string | null;
};

/** 정산 상태 변경 이력 1건 — 호출한 트랜잭션 안에서 쓴다 */
export async function recordSettlementEvent(
  manager: EntityManager,
  input: SettlementEventInput,
): Promise<void> {
  const repository = manager.getRepository(PartnerSettlementEventEntity);
  await repository.save(
    repository.create({
      partnerId: input.partnerId,
      entityType: input.entityType,
      entityId: input.entityId,
      action: input.action,
      fromStatus: input.fromStatus ?? null,
      toStatus: input.toStatus ?? null,
      beforeData: input.beforeData ?? null,
      afterData: input.afterData ?? null,
      reason: input.reason ?? null,
      actorUserId: input.actorUserId,
      ipAddress: input.ipAddress ?? null,
    }),
  );
}

/** `PS-20261211-3F9A1C` 같은 사람이 읽는 번호 (unique 인덱스가 최종 보호) */
export function buildSettlementNumber(prefix: 'PS' | 'PD', at: Date): string {
  const date = toKstDateString(at).replaceAll('-', '');
  return `${prefix}-${date}-${randomBytes(3).toString('hex').toUpperCase()}`;
}

const USDT_SCALE = 1_000_000n;
const RATE_SCALE = 10_000n;

function toScaled(value: string, scale: bigint, digits: number): bigint {
  const [whole, fraction = ''] = value.split('.');
  return BigInt(whole) * scale + BigInt(fraction.padEnd(digits, '0'));
}

/** USDT 수량 × 환율 → 원화 인정액 (원 미만 버림). float를 쓰지 않는다 */
export function usdtToKrw(assetAmount: string, exchangeRate: string): string {
  const product =
    toScaled(assetAmount, USDT_SCALE, 6) *
    toScaled(exchangeRate, RATE_SCALE, 4);
  return (product / (USDT_SCALE * RATE_SCALE)).toString();
}

/**
 * TXID 한 가지 형태 — 소문자, `0x` 없음.
 * EVM 체인은 `0x`를 붙여 쓰기도 해서, 그대로 두면 같은 전송이 두 번 등록된다.
 */
export function normalizeTxHash(txHash: string): string {
  return txHash.trim().toLowerCase().replace(/^0x/, '');
}
