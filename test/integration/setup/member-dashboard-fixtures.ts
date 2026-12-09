import { randomUUID } from 'crypto';
import { DataSource } from 'typeorm';

/**
 * 회원 대시보드 통합 테스트용 최소 seed. 도메인 서비스를 거치지 않고 집계에 필요한 컬럼만 SQL로 넣는다.
 * 시각은 모두 ISO 문자열(UTC).
 */
export async function seedMemberUser(
  ds: DataSource,
  times: {
    submittedAt?: string;
    approvedAt?: string;
    rejectedAt?: string;
    suspendedAt?: string;
  } = {},
): Promise<string> {
  const id = randomUUID();
  await ds.query(
    `INSERT INTO users (id, login_id, password_hash, phone_e164,
       registration_submitted_at, approved_at, rejected_at, suspended_at)
     VALUES ($1, $2, 'x', $3, COALESCE($4::timestamptz, '2025-01-01T00:00:00Z'), $5, $6, $7)`,
    [
      id,
      `m-${id.slice(0, 12)}`,
      `+8210${Math.floor(Math.random() * 1e8)
        .toString()
        .padStart(8, '0')}`,
      times.submittedAt ?? null,
      times.approvedAt ?? null,
      times.rejectedAt ?? null,
      times.suspendedAt ?? null,
    ],
  );
  return id;
}

export async function seedMemberBankAccount(
  ds: DataSource,
  userId: string,
  input: { requestedAt?: string; replacesBankAccountId?: string } = {},
): Promise<string> {
  const id = randomUUID();
  await ds.query(
    `INSERT INTO user_bank_accounts (id, user_id, bank_code, account_number_encrypted,
       account_number_hash, account_number_masked, holder_name, replaces_bank_account_id, requested_at)
     VALUES ($1, $2, '088', '\\x00', $3, '****0000', '홍길동', $4, COALESCE($5::timestamptz, now()))`,
    [
      id,
      userId,
      id.replace(/-/g, '').padEnd(64, '0'),
      input.replacesBankAccountId ?? null,
      input.requestedAt ?? null,
    ],
  );
  return id;
}

export async function seedSellOrder(
  ds: DataSource,
  sellerUserId: string,
  input: { coinAmount: string; createdAt: string },
): Promise<string> {
  const policyId = randomUUID();
  await ds.query(
    `INSERT INTO matching_policies (id, min_split_ratio_bps, buyer_payment_timeout_seconds,
       seller_confirmation_timeout_seconds, effective_from)
     VALUES ($1, 1000, 600, 600, '2026-01-01T00:00:00Z')`,
    [policyId],
  );
  const id = randomUUID();
  await ds.query(
    `INSERT INTO sell_orders (id, order_number, seller_user_id, matching_policy_id,
       original_coin_amount, remaining_coin_amount, minimum_trade_amount,
       min_split_ratio_bps_snapshot, status, created_at)
     VALUES ($1, $2, $3, $4, $5, $5, 100, 1000, 'OPEN', $6)`,
    [
      id,
      `S-${id.slice(0, 8)}`,
      sellerUserId,
      policyId,
      input.coinAmount,
      input.createdAt,
    ],
  );
  return id;
}

export async function seedBuyOrder(
  ds: DataSource,
  buyerUserId: string,
  input: {
    coinAmount: string;
    createdAt: string;
    status?: 'MATCHING' | 'COMPLETED' | 'CANCELLED' | 'EXPIRED';
    endedAt?: string;
  },
): Promise<string> {
  const id = randomUUID();
  const status = input.status ?? 'MATCHING';
  await ds.query(
    `INSERT INTO buy_orders (id, order_number, buyer_user_id, coin_amount, status, created_at,
       cancelled_at, expired_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      id,
      `B-${id.slice(0, 8)}`,
      buyerUserId,
      input.coinAmount,
      status,
      input.createdAt,
      status === 'CANCELLED' ? (input.endedAt ?? null) : null,
      status === 'EXPIRED' ? (input.endedAt ?? null) : null,
    ],
  );
  return id;
}

export async function seedTrade(
  ds: DataSource,
  input: {
    buyOrderId: string;
    sellOrderId: string;
    buyerUserId: string;
    sellerUserId: string;
    sellerBankAccountId: string;
    coinAmount: string;
    createdAt: string;
    status: 'WAITING_BUYER_PAYMENT' | 'COMPLETED' | 'CANCELLED';
    endedAt?: string;
  },
): Promise<string> {
  const id = randomUUID();
  await ds.query(
    `INSERT INTO trades (id, trade_number, buy_order_id, sell_order_id, buyer_user_id, seller_user_id,
       seller_bank_account_id, seller_bank_code, seller_account_number, seller_account_holder_name,
       coin_amount, payment_amount, status, buyer_payment_timeout_seconds, buyer_payment_due_at,
       seller_confirmation_timeout_seconds, created_at, completed_at, cancelled_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, '088', '00000000', '홍길동', $8, $8, $9, 600,
       $10::timestamptz + interval '10 minutes', 600, $10, $11, $12)`,
    [
      id,
      `T-${id.slice(0, 8)}`,
      input.buyOrderId,
      input.sellOrderId,
      input.buyerUserId,
      input.sellerUserId,
      input.sellerBankAccountId,
      input.coinAmount,
      input.status,
      input.createdAt,
      input.status === 'COMPLETED' ? (input.endedAt ?? null) : null,
      input.status === 'CANCELLED' ? (input.endedAt ?? null) : null,
    ],
  );
  return id;
}

export async function seedTradeEvent(
  ds: DataSource,
  tradeId: string,
  eventCode: string,
  createdAt: string,
): Promise<void> {
  await ds.query(
    `INSERT INTO trade_events (trade_id, event_code, actor_type, created_at)
     VALUES ($1, $2, 'SYSTEM', $3)`,
    [tradeId, eventCode, createdAt],
  );
}

export async function seedDispute(
  ds: DataSource,
  tradeId: string,
  input: { requestedAt: string; resolvedAt?: string },
): Promise<void> {
  await ds.query(
    `INSERT INTO trade_disputes (dispute_number, trade_id, reason_code, status, requested_at, resolved_at)
     VALUES ($1, $2, 'PAYMENT_NOT_RECEIVED', $3, $4, $5)`,
    [
      `D-${randomUUID().slice(0, 8)}`,
      tradeId,
      input.resolvedAt ? 'RESOLVED' : 'OPEN_UNASSIGNED',
      input.requestedAt,
      input.resolvedAt ?? null,
    ],
  );
}
