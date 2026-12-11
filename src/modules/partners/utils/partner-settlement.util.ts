import { createHash, randomBytes } from 'crypto';
import { Brackets, DataSource, EntityManager, QueryFailedError } from 'typeorm';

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

/** 이력 조회 대상 — 한 종류의 엔티티 id 묶음 */
export type SettlementEventRef = {
  entityType: PartnerSettlementEntityType;
  ids: string[];
};

/** 정산서·입금 상세의 이력 (오래된 순). id가 빈 묶음은 조건에서 뺀다 */
export async function findSettlementEvents(
  dataSource: DataSource,
  refs: SettlementEventRef[],
): Promise<PartnerSettlementEventEntity[]> {
  const targets = refs.filter((ref) => ref.ids.length > 0);
  if (targets.length === 0) {
    return [];
  }
  return dataSource
    .getRepository(PartnerSettlementEventEntity)
    .createQueryBuilder('event')
    .where(
      new Brackets((where) => {
        targets.forEach((ref, index) => {
          where.orWhere(
            `(event.entityType = :type${index} AND event.entityId IN (:...ids${index}))`,
            { [`type${index}`]: ref.entityType, [`ids${index}`]: ref.ids },
          );
        });
      }),
    )
    .orderBy('event.createdAt', 'ASC')
    .getMany();
}

const NUMBER_COLUMNS = {
  statement: {
    table: 'partner_settlement_statements',
    column: 'statement_number',
  },
  deposit: { table: 'partner_settlement_deposits', column: 'deposit_number' },
} as const;

/** id → 정산서·입금 번호 */
export async function settlementNumbersOf(
  dataSource: DataSource,
  kind: keyof typeof NUMBER_COLUMNS,
  ids: string[],
): Promise<Map<string, string>> {
  if (ids.length === 0) {
    return new Map();
  }
  const { table, column } = NUMBER_COLUMNS[kind];
  const rows: Array<{ id: string; number: string }> = await dataSource.query(
    `SELECT id, ${column} AS number FROM ${table} WHERE id = ANY($1::uuid[])`,
    [[...new Set(ids)]],
  );
  return new Map(rows.map((row) => [row.id, row.number]));
}

/** unique 위반이면 제약 이름, 아니면 null */
export function uniqueViolationConstraint(error: unknown): string | null {
  if (!(error instanceof QueryFailedError)) {
    return null;
  }
  const driverError = error.driverError as {
    code?: unknown;
    constraint?: unknown;
  } | null;
  if (driverError?.code !== '23505') {
    return null;
  }
  return typeof driverError.constraint === 'string'
    ? driverError.constraint
    : null;
}

const SETTLEMENT_NUMBER_CONSTRAINTS = new Set([
  'ux_partner_settlement_statements_number',
  'ux_partner_settlement_deposits_number',
]);
const SETTLEMENT_NUMBER_MAX_ATTEMPTS = 3;

/**
 * 정산서·입금 번호(날짜 + 랜덤 6자리)가 겹치면 트랜잭션을 통째로 다시 돌린다 (최대 3번).
 * `run`은 매번 번호를 새로 만들어야 한다. 다른 오류는 바로 던진다.
 */
export async function retryOnSettlementNumberCollision<T>(
  run: () => Promise<T>,
): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await run();
    } catch (error) {
      const constraint = uniqueViolationConstraint(error);
      const isNumberCollision =
        constraint !== null && SETTLEMENT_NUMBER_CONSTRAINTS.has(constraint);
      if (!isNumberCollision || attempt >= SETTLEMENT_NUMBER_MAX_ATTEMPTS) {
        throw error;
      }
    }
  }
}

/** `PS-20261211-3F9A1C` 같은 사람이 읽는 번호 (unique 인덱스가 최종 보호, 겹치면 다시 시도) */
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

/** 은행 거래번호 — 공백을 모두 지우고 대문자로 (표기만 다른 같은 거래를 한 번만 받는다) */
export function normalizeBankTransactionId(bankTransactionId: string): string {
  return bankTransactionId.replace(/\s+/g, '').toUpperCase();
}

/** 입금 등록 멱등성 비교 값 — 서버가 정규화한 필드만 넣는다 (증빙 파일은 별도 API) */
export type SettlementDepositRequestFields = {
  partnerId: string;
  method: string;
  krwAmount: string;
  network: string | null;
  txHash: string | null;
  eventIndex: number | null;
  assetAmount: string | null;
  fromAddress: string | null;
  toAddress: string | null;
  exchangeRate: string | null;
  depositorName: string | null;
  bankTransactionId: string | null;
  depositedAt: Date;
  memo: string | null;
  allocations: Array<{ statementId: string; krwAmount: string }>;
};

/**
 * 같은 Idempotency-Key 재요청이 처음과 같은 내용인지 가리는 sha256.
 * 키 순서·배분 순서와 관계없이 같은 내용이면 같은 값이다.
 */
export function hashSettlementDepositRequest(
  fields: SettlementDepositRequestFields,
): string {
  const payload: Record<string, unknown> = {
    ...fields,
    depositedAt: fields.depositedAt.toISOString(),
    allocations: [...fields.allocations]
      .sort((a, b) => a.statementId.localeCompare(b.statementId))
      .map((allocation) => [allocation.statementId, allocation.krwAmount]),
  };
  const canonical = JSON.stringify(
    Object.keys(payload)
      .sort()
      .map((key) => [key, payload[key] ?? null]),
  );
  return createHash('sha256').update(canonical).digest('hex');
}
