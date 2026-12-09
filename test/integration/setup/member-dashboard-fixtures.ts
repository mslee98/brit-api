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
    /** 주면 user_profiles도 만든다 */
    name?: string;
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
  if (times.name) {
    await ds.query(
      `INSERT INTO user_profiles (user_id, name, resident_registration_number, birth_date,
         gender_code, mobile_carrier, pin_hash)
       VALUES ($1, $2, $3, '1990-01-01', 'M', 'SKT', 'x')`,
      [
        id,
        times.name,
        `900101-${String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}`,
      ],
    );
  }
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
  input: {
    coinAmount: string;
    createdAt: string;
    status?: 'OPEN' | 'PARTIALLY_MATCHED' | 'COMPLETED';
    /** 없으면 전부 남음. 차액은 completed_coin_amount로 넣어 원장 CHECK를 맞춘다 */
    remainingCoinAmount?: string;
  },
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
       original_coin_amount, remaining_coin_amount, completed_coin_amount, minimum_trade_amount,
       min_split_ratio_bps_snapshot, status, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $5::bigint - $6::bigint, 100, 1000, $7, $8)`,
    [
      id,
      `S-${id.slice(0, 8)}`,
      sellerUserId,
      policyId,
      input.coinAmount,
      input.remainingCoinAmount ?? input.coinAmount,
      input.status ?? 'OPEN',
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
    status?:
      'MATCHING' | 'REQUEST_PENDING' | 'COMPLETED' | 'CANCELLED' | 'EXPIRED';
    endedAt?: string;
    matchedCoinAmount?: string;
  },
): Promise<string> {
  const id = randomUUID();
  const status = input.status ?? 'MATCHING';
  await ds.query(
    `INSERT INTO buy_orders (id, order_number, buyer_user_id, coin_amount, status, created_at,
       cancelled_at, expired_at, matched_coin_amount)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [
      id,
      `B-${id.slice(0, 8)}`,
      buyerUserId,
      input.coinAmount,
      status,
      input.createdAt,
      status === 'CANCELLED' ? (input.endedAt ?? null) : null,
      status === 'EXPIRED' ? (input.endedAt ?? null) : null,
      input.matchedCoinAmount ?? null,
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
    status:
      | 'WAITING_BUYER_PAYMENT'
      | 'WAITING_SELLER_CONFIRMATION'
      | 'COIN_TRANSFERRING'
      | 'PAYMENT_TIMEOUT'
      | 'DISPUTED'
      | 'COMPLETED'
      | 'CANCELLED';
    endedAt?: string;
    coinTransferStartedAt?: string;
    reportedAt?: string;
    confirmedAt?: string;
    cancellationReason?: string;
    tradeRequestId?: string;
  },
): Promise<string> {
  const id = randomUUID();
  await ds.query(
    `INSERT INTO trades (id, trade_number, buy_order_id, sell_order_id, buyer_user_id, seller_user_id,
       seller_bank_account_id, seller_bank_code, seller_account_number, seller_account_holder_name,
       coin_amount, payment_amount, status, buyer_payment_timeout_seconds, buyer_payment_due_at,
       seller_confirmation_timeout_seconds, created_at, completed_at, cancelled_at,
       coin_transfer_started_at, buyer_reported_paid_at, seller_confirmed_at,
       cancellation_reason, trade_request_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, '088', '00000000', '홍길동', $8, $8, $9, 600,
       $10::timestamptz + interval '10 minutes', 600, $10, $11, $12, $13, $14, $15, $16, $17)`,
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
      input.coinTransferStartedAt ?? null,
      input.reportedAt ?? null,
      input.confirmedAt ?? null,
      input.cancellationReason ?? null,
      input.tradeRequestId ?? null,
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
  input: {
    requestedAt: string;
    resolvedAt?: string;
    status?: 'OPEN_UNASSIGNED' | 'ASSIGNED' | 'RESOLVED';
    reasonCode?: string;
    resolution?: 'FORCE_COMPLETE' | 'FORCE_CANCEL' | 'RESUME';
    assignedAt?: string;
  },
): Promise<void> {
  await ds.query(
    `INSERT INTO trade_disputes (dispute_number, trade_id, reason_code, status, requested_at, resolved_at,
       resolution, assigned_at)
     VALUES ($1, $2, $6, $3, $4, $5, $7, $8)`,
    [
      `D-${randomUUID().slice(0, 8)}`,
      tradeId,
      input.status ?? (input.resolvedAt ? 'RESOLVED' : 'OPEN_UNASSIGNED'),
      input.requestedAt,
      input.resolvedAt ?? null,
      input.reasonCode ?? 'PAYMENT_NOT_RECEIVED',
      input.resolution ?? (input.resolvedAt ? 'FORCE_COMPLETE' : null),
      input.assignedAt ?? null,
    ],
  );
}

export async function seedTradeRequest(
  ds: DataSource,
  input: {
    buyOrderId: string;
    sellOrderId: string;
    buyerUserId: string;
    sellerUserId: string;
    status: 'PENDING_SELLER' | 'ACCEPTED' | 'REJECTED' | 'EXPIRED';
    /** 결말 시각 → 상태에 맞는 accepted_at · rejected_at · expired_at */
    decidedAt?: string;
    createdAt?: string;
    origin?: 'MATCHING' | 'MARKET';
    rejectionReasonCode?:
      'NOT_AVAILABLE_NOW' | 'AMOUNT_NOT_PREFERRED' | 'OTHER';
  },
): Promise<string> {
  const id = randomUUID();
  await ds.query(
    `INSERT INTO trade_requests (id, buy_order_id, sell_order_id, buyer_user_id, seller_user_id,
       requested_coin_amount, match_type, status, expires_at, origin,
       accepted_at, rejected_at, expired_at, created_at, rejection_reason_code)
     VALUES ($9, $1, $2, $3, $4, 100, 'EXACT', $5, now() + interval '10 minutes', $10,
       $6, $7, $8, COALESCE($11::timestamptz, now()), $12)`,
    [
      input.buyOrderId,
      input.sellOrderId,
      input.buyerUserId,
      input.sellerUserId,
      input.status,
      input.status === 'ACCEPTED' ? (input.decidedAt ?? null) : null,
      input.status === 'REJECTED' ? (input.decidedAt ?? null) : null,
      input.status === 'EXPIRED' ? (input.decidedAt ?? null) : null,
      id,
      input.origin ?? 'MATCHING',
      input.createdAt ?? null,
      input.rejectionReasonCode ?? null,
    ],
  );
  return id;
}

export async function seedMatchingAttempt(
  ds: DataSource,
  buyOrderId: string,
  result: 'MATCHED' | 'NO_MATCH' | 'SUGGESTED',
  attemptedAt: string,
  reasonCode: string | null = null,
): Promise<void> {
  await ds.query(
    `INSERT INTO matching_attempts (buy_order_id, result, attempted_at, reason_code)
     VALUES ($1, $2, $3, $4)`,
    [buyOrderId, result, attemptedAt, reasonCode],
  );
}
