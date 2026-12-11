import { randomUUID } from 'crypto';

import type { DataSource, EntityManager } from 'typeorm';

import {
  encryptAccountNumber,
  hashAccountNumber,
  maskAccountNumber,
} from '../../../common/utils/account-crypto.util';
import { TradeRequestRejectionReason } from '../../../modules/matching/domain/enums/trade-request-rejection-reason.enum';
import { kstYyyymmdd } from '../../../modules/orders/utils/order-number.util';
import { PartnerExchangeStatus } from '../../../modules/partners/domain/enums/partner-exchange-status.enum';
import { PartnerExchangeType } from '../../../modules/partners/domain/enums/partner-exchange-type.enum';
import { PartnerExternalResultStatus } from '../../../modules/partners/domain/enums/partner-external-result-status.enum';
import { PartnerFeeTarget } from '../../../modules/partners/domain/enums/partner-fee-target.enum';
import { PartnerFeeAccrualStatus } from '../../../modules/partners/domain/enums/partner-fee-accrual-status.enum';
import { PartnerPaymentIntentStatus } from '../../../modules/partners/domain/enums/partner-payment-intent-status.enum';
import { PartnerFeePolicyEntity } from '../../../modules/partners/infrastructure/entities/partner-fee-policy.entity';
import { calculateTotalFee } from '../../../modules/partners/utils/partner-fee.util';
import { selectApplicableFeePolicy } from '../../../modules/partners/utils/partner-fee-policy-select.util';
import { TradeDisputeReasonCode } from '../../../modules/trades/domain/enums/trade-dispute-reason-code.enum';
import { TradeDisputeResolution } from '../../../modules/trades/domain/enums/trade-dispute-resolution.enum';
import { TradeEventCode } from '../../../modules/trades/domain/enums/trade-event-code.enum';
import type { SampleContext } from './accounts';

/**
 * 대시보드 전날·전주·전달 비교용 과거 이력 (2026-01-01 ~ 오늘).
 * 이력 전용 회원(hist*)의 거래만 SQL로 시각을 정해 넣는다 — 지갑·원장과는 연결하지 않는다(합의된 범위).
 * 진행 중 상태는 넣지 않는다. 워커나 관리자 조치가 없는 Coin을 움직이려 하기 때문이다.
 */

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const KST_OFFSET = 9 * HOUR;
const HISTORY_FROM = new Date('2026-01-01T00:00:00+09:00');
const RECENT_FROM = new Date('2026-11-01T00:00:00+09:00');
const HIST_BANK_CODE = '088';

type Row = Record<string, unknown>;

/** 결정적 난수 — 같은 날 다시 돌리면 같은 모양 */
function createRandom(seed: number) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
  const int = (min: number, max: number) =>
    min + Math.floor(next() * (max - min + 1));
  return {
    next,
    int,
    chance: (p: number) => next() < p,
    pick: <T>(items: readonly T[]): T => items[int(0, items.length - 1)],
    hex: (length: number) =>
      Array.from({ length }, () => int(0, 15).toString(16)).join(''),
  };
}

function kstMidnight(at: Date): Date {
  const kst = new Date(at.getTime() + KST_OFFSET);
  return new Date(
    Date.UTC(kst.getUTCFullYear(), kst.getUTCMonth(), kst.getUTCDate()) -
      KST_OFFSET,
  );
}

const plus = (at: Date, ms: number) => new Date(at.getTime() + ms);
const minutes = (count: number) => count * 60_000;
const seconds = (count: number) => count * 1000;

/** 여러 행을 파라미터 한도 안에서 나눠 넣는다 */
async function insertRows(
  manager: EntityManager,
  table: string,
  rows: Row[],
): Promise<void> {
  if (rows.length === 0) {
    return;
  }
  const columns = Object.keys(rows[0]);
  const existing: Array<{ column_name: string }> = await manager.query(
    `SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1`,
    [table],
  );
  const known = new Set(existing.map((row) => row.column_name));
  const unknownColumns = columns.filter((column) => !known.has(column));
  if (unknownColumns.length > 0) {
    throw new Error(`${table}: 없는 컬럼 ${unknownColumns.join(', ')}`);
  }
  const mismatched = rows.find(
    (row) =>
      Object.keys(row).length !== columns.length ||
      columns.some((column) => !(column in row)),
  );
  if (mismatched) {
    throw new Error(`${table}: 행마다 컬럼 구성이 달라요`);
  }
  const chunkSize = Math.max(1, Math.floor(30_000 / columns.length));
  for (let start = 0; start < rows.length; start += chunkSize) {
    const chunk = rows.slice(start, start + chunkSize);
    const params: unknown[] = [];
    const values = chunk.map((row) => {
      const placeholders = columns.map((column) => {
        params.push(row[column] ?? null);
        return `$${params.length}`;
      });
      return `(${placeholders.join(', ')})`;
    });
    await manager.query(
      `INSERT INTO ${table} (${columns.map((c) => `"${c}"`).join(', ')}) VALUES ${values.join(', ')}`,
      params,
    );
  }
}

type HistUser = {
  id: string;
  loginId: string;
  name: string;
  approvedAt: Date | null;
  isTradable: boolean;
  /** 시점별 사용 계좌 */
  accounts: Array<{
    id: string;
    number: string;
    activeFrom: Date;
    activeTo: Date | null;
  }>;
};

const SURNAMES = [
  '김',
  '이',
  '박',
  '최',
  '정',
  '강',
  '조',
  '윤',
  '장',
  '임',
  '한',
  '오',
  '서',
  '신',
  '권',
  '황',
];
const GIVEN = [
  '민준',
  '서윤',
  '도윤',
  '하은',
  '시우',
  '지아',
  '주원',
  '수아',
  '하준',
  '지유',
  '예준',
  '채원',
  '건우',
  '소율',
  '현우',
  '다은',
];

export type HistoryInput = {
  dataSource: DataSource;
  ctx: SampleContext;
  passwordHash: string;
  pinHash: string;
  encryptionKey: string;
  identityPepper: string;
};

export type HistorySummary = {
  users: number;
  trades: number;
  disputes: number;
  partnerExchanges: number;
};

export async function seedHistory(
  input: HistoryInput,
): Promise<HistorySummary> {
  const { dataSource, ctx } = input;
  const random = createRandom(20261211);
  const cap = plus(ctx.now, -minutes(30));
  const reviewer = ctx.adminIds.admin01;

  const [{ id: matchingPolicyId }]: Array<{ id: string }> =
    await dataSource.query(
      `SELECT id FROM matching_policies WHERE is_active ORDER BY effective_from DESC LIMIT 1`,
    );

  const days: Date[] = [];
  for (
    let day = kstMidnight(HISTORY_FROM);
    day.getTime() <= kstMidnight(ctx.now).getTime();
    day = plus(day, DAY)
  ) {
    days.push(day);
  }
  const isRecent = (day: Date) => day.getTime() >= RECENT_FROM.getTime();
  const isToday = (day: Date) =>
    day.getTime() === kstMidnight(ctx.now).getTime();
  /** 그날 07~24시 사이, 오늘이면 cap 이전 */
  const timeIn = (day: Date): Date | null => {
    const from = plus(day, 7 * HOUR);
    const to = new Date(Math.min(plus(day, DAY).getTime(), cap.getTime()));
    if (to.getTime() <= day.getTime()) {
      return null;
    }
    const start = to.getTime() > from.getTime() ? from : day;
    return new Date(
      start.getTime() + random.next() * (to.getTime() - start.getTime()),
    );
  };

  // ───────── 회원 ─────────
  const users: HistUser[] = [];
  const userRows: Row[] = [];
  const profileRows: Row[] = [];
  const accountRows: Row[] = [];
  const changedAccountRows: Row[] = [];

  const addUser = (submittedAt: Date) => {
    const serial = users.length + 1;
    const loginId = `hist${String(serial).padStart(3, '0')}`;
    const name = random.pick(SURNAMES) + random.pick(GIVEN);
    const id = randomUUID();
    let status: 'PENDING' | 'ACTIVE' | 'REJECTED' = 'ACTIVE';
    let approvedAt: Date | null = plus(submittedAt, random.int(1, 20) * HOUR);
    let rejectedAt: Date | null = null;
    if (random.chance(0.08)) {
      status = 'REJECTED';
      rejectedAt = plus(submittedAt, random.int(2, 30) * HOUR);
      approvedAt = null;
    }
    const decidedAt = approvedAt ?? rejectedAt;
    if (
      (decidedAt && decidedAt.getTime() > cap.getTime()) ||
      (submittedAt.getTime() > ctx.now.getTime() - 2 * DAY &&
        random.chance(0.4))
    ) {
      status = 'PENDING';
      approvedAt = null;
      rejectedAt = null;
    }
    const accountNumber = `4444${String(serial).padStart(9, '0')}`;
    const accountId = randomUUID();
    users.push({
      id,
      loginId,
      name,
      approvedAt,
      isTradable: status === 'ACTIVE',
      accounts: [
        {
          id: accountId,
          number: accountNumber,
          activeFrom: approvedAt ?? submittedAt,
          activeTo: null,
        },
      ],
    });
    userRows.push({
      id,
      login_id: loginId,
      password_hash: input.passwordHash,
      phone_e164: `+82105${String(serial).padStart(7, '0')}`,
      status,
      registration_submitted_at: submittedAt,
      approved_at: approvedAt,
      approved_by_user_id: approvedAt ? reviewer : null,
      rejected_at: rejectedAt,
      rejection_reason: rejectedAt
        ? '신분증 사진이 흐려서 확인할 수 없어요.'
        : null,
      created_at: submittedAt,
    });
    profileRows.push({
      user_id: id,
      name,
      resident_registration_number: `8${serial % 10}${String((serial % 12) + 1).padStart(2, '0')}${String((serial % 28) + 1).padStart(2, '0')}-${serial % 2 ? 1 : 2}${String(serial).padStart(6, '0')}`,
      birth_date: `198${serial % 10}-${String((serial % 12) + 1).padStart(2, '0')}-${String((serial % 28) + 1).padStart(2, '0')}`,
      gender_code: serial % 2 ? 'M' : 'F',
      mobile_carrier: random.pick(['SKT', 'KT', 'LGU']),
      nickname: `${name}${serial}`,
      pin_hash: input.pinHash,
      created_at: submittedAt,
    });
    accountRows.push({
      id: accountId,
      user_id: id,
      bank_code: HIST_BANK_CODE,
      account_number_encrypted: encryptAccountNumber(
        accountNumber,
        input.encryptionKey,
      ),
      account_number_hash: hashAccountNumber(
        accountNumber,
        input.identityPepper,
      ),
      account_number_masked: maskAccountNumber(accountNumber),
      holder_name: name,
      status:
        status === 'ACTIVE'
          ? 'ACTIVE'
          : status === 'REJECTED'
            ? 'REJECTED'
            : 'PENDING_APPROVAL',
      requested_at: submittedAt,
      reviewed_at: approvedAt ?? rejectedAt,
      reviewed_by_user_id: approvedAt || rejectedAt ? reviewer : null,
      rejection_reason: rejectedAt ? '예금주 확인이 필요해요.' : null,
      activated_at: approvedAt,
      created_at: submittedAt,
    });
  };

  // 기간 시작 전부터 거래하던 회원 20명
  for (let index = 0; index < 20; index += 1) {
    addUser(
      new Date(`2025-12-${String(index + 1).padStart(2, '0')}T10:00:00+09:00`),
    );
  }
  for (const day of days) {
    const count = isToday(day)
      ? random.int(1, 3)
      : isRecent(day)
        ? random.int(1, 4)
        : random.chance(0.6)
          ? 1
          : 0;
    for (let index = 0; index < count; index += 1) {
      const at = timeIn(day);
      if (at) {
        addUser(at);
      }
    }
  }

  // 정지 3명 (11월 이후)
  const veterans = users.filter(
    (user) =>
      user.isTradable && user.approvedAt && user.approvedAt < RECENT_FROM,
  );
  for (const user of veterans.slice(3, 6)) {
    const row = userRows.find((candidate) => candidate.id === user.id)!;
    const suspendedAt = timeIn(random.pick(days.filter(isRecent)))!;
    Object.assign(row, {
      status: 'SUSPENDED',
      suspended_at: suspendedAt,
      suspension_reason: '거래 상대 신고 누적',
      suspended_by_user_id: reviewer,
    });
    user.isTradable = false;
  }

  // 계좌 변경 12건 — 8건 승인(옛 계좌 RETIRED) · 4건 반려
  for (const [index, user] of veterans.slice(6, 18).entries()) {
    const candidates = days.filter(
      (day) => day > user.approvedAt! && day.getTime() < cap.getTime() - DAY,
    );
    const requestedAt = candidates.length
      ? timeIn(random.pick(candidates))
      : null;
    if (!requestedAt) {
      continue;
    }
    const reviewedAt = plus(requestedAt, random.int(1, 12) * HOUR);
    const isApproved = index < 8 && reviewedAt.getTime() < cap.getTime();
    const previous = user.accounts[0];
    const accountNumber = `5555${String(index + 1).padStart(9, '0')}`;
    const id = randomUUID();
    changedAccountRows.push({
      id,
      user_id: user.id,
      bank_code: '004',
      account_number_encrypted: encryptAccountNumber(
        accountNumber,
        input.encryptionKey,
      ),
      account_number_hash: hashAccountNumber(
        accountNumber,
        input.identityPepper,
      ),
      account_number_masked: maskAccountNumber(accountNumber),
      holder_name: user.name,
      status: isApproved ? 'ACTIVE' : 'REJECTED',
      replaces_bank_account_id: previous.id,
      requested_at: requestedAt,
      reviewed_at: reviewedAt,
      reviewed_by_user_id: reviewer,
      rejection_reason: isApproved ? null : '통장 사본의 예금주가 달라요.',
      activated_at: isApproved ? reviewedAt : null,
      created_at: requestedAt,
    });
    if (isApproved) {
      const old = accountRows.find((row) => row.id === previous.id)!;
      Object.assign(old, { status: 'RETIRED', retired_at: reviewedAt });
      previous.activeTo = reviewedAt;
      user.accounts.push({
        id,
        number: accountNumber,
        activeFrom: reviewedAt,
        activeTo: null,
      });
    }
  }

  // ───────── 회원 간 거래 ─────────
  const counters = new Map<string, number>();
  const nextNumber = (prefix: 'BO' | 'SO' | 'TO' | 'TD', at: Date) => {
    const key = `${prefix}:${kstYyyymmdd(at)}`;
    const value = (counters.get(key) ?? 0) + 1;
    counters.set(key, value);
    return `${prefix}-${kstYyyymmdd(at)}-${String(value).padStart(6, '0')}`;
  };
  const sellRows: Row[] = [];
  const buyRows: Row[] = [];
  const requestRows: Row[] = [];
  const tradeRows: Row[] = [];
  const attemptRows: Row[] = [];
  const eventRows: Row[] = [];
  const disputeRows: Row[] = [];

  const tradersAt = (at: Date) =>
    users.filter(
      (user) =>
        user.isTradable &&
        user.approvedAt &&
        user.approvedAt.getTime() < at.getTime() - HOUR,
    );
  const accountAt = (user: HistUser, at: Date) =>
    user.accounts.find(
      (account) =>
        account.activeFrom <= at &&
        (!account.activeTo || account.activeTo > at),
    ) ?? user.accounts[0];
  const event = (
    tradeId: string,
    code: TradeEventCode,
    at: Date,
    actor: 'SYSTEM' | 'BUYER' | 'SELLER' | 'ADMIN',
    actorUserId: string | null = null,
  ) =>
    eventRows.push({
      trade_id: tradeId,
      event_code: code,
      actor_type: actor,
      actor_user_id: actorUserId,
      created_at: at,
    });

  type Outcome =
    'COMPLETED' | 'TIMEOUT' | 'CANCELLED' | 'DISPUTE' | 'SELLER_TIMEOUT';
  const randomOutcome = (): Outcome => {
    const roll = random.next();
    if (roll < 0.72) return 'COMPLETED';
    if (roll < 0.82) return 'TIMEOUT';
    if (roll < 0.9) return 'CANCELLED';
    if (roll < 0.96) return 'DISPUTE';
    return 'SELLER_TIMEOUT';
  };
  const forced: Outcome[] = [
    'COMPLETED',
    'COMPLETED',
    'COMPLETED',
    'TIMEOUT',
    'DISPUTE',
    'CANCELLED',
  ];

  for (const day of days) {
    const count = isToday(day)
      ? random.int(8, 15)
      : isRecent(day)
        ? random.int(15, 35)
        : [0, 6].includes(new Date(day.getTime() + KST_OFFSET).getUTCDay())
          ? random.int(1, 2)
          : random.int(1, 5);
    for (let index = 0; index < count; index += 1) {
      const at = timeIn(day);
      if (!at) continue;
      const pool = tradersAt(at);
      if (pool.length < 4) continue;
      const seller = random.pick(pool);
      let buyer = random.pick(pool);
      while (buyer.id === seller.id) buyer = random.pick(pool);

      let outcome: Outcome =
        isRecent(day) && index < forced.length
          ? forced[index]
          : randomOutcome();
      const amount = String(random.int(1, 50) * 10_000);
      const origin = random.chance(0.7) ? 'MATCHING' : 'MARKET';
      const sellCreated = plus(at, -minutes(random.int(10, 240)));
      const buyCreated = plus(at, -minutes(random.int(1, 5)));
      const reported = plus(at, seconds(random.int(60, 280)));
      const confirmed = plus(reported, seconds(random.int(30, 170)));

      // 분쟁은 판결까지 끝나야 한다 — 시간이 모자라면 정상 완료로 바꾼다
      const disputeAt =
        outcome === 'SELLER_TIMEOUT'
          ? plus(reported, seconds(180))
          : plus(reported, minutes(random.int(5, 60)));
      const assignedAt = plus(disputeAt, minutes(random.int(10, 120)));
      let resolvedAt = plus(assignedAt, random.int(1, 30) * HOUR);
      if (
        (outcome === 'DISPUTE' || outcome === 'SELLER_TIMEOUT') &&
        resolvedAt.getTime() > cap.getTime()
      ) {
        resolvedAt = new Date(
          Math.min(cap.getTime(), plus(assignedAt, HOUR).getTime()),
        );
        if (resolvedAt.getTime() <= assignedAt.getTime()) outcome = 'COMPLETED';
      }
      const timeoutCancelAt = plus(
        at,
        seconds(300) + minutes(random.int(5, 90)),
      );
      if (outcome === 'TIMEOUT' && timeoutCancelAt.getTime() > cap.getTime())
        outcome = 'COMPLETED';

      const sellOrderId = randomUUID();
      const buyOrderId = randomUUID();
      const requestId = randomUUID();
      const tradeId = randomUUID();
      const account = accountAt(seller, at);
      const isForceCancel = random.chance(0.3);
      const isDisputed = outcome === 'DISPUTE' || outcome === 'SELLER_TIMEOUT';
      const isCompleted =
        outcome === 'COMPLETED' || (isDisputed && !isForceCancel);
      const endedAt =
        outcome === 'COMPLETED'
          ? plus(confirmed, seconds(5))
          : outcome === 'TIMEOUT'
            ? timeoutCancelAt
            : outcome === 'CANCELLED'
              ? plus(at, seconds(random.int(30, 240)))
              : resolvedAt;

      sellRows.push({
        id: sellOrderId,
        order_number: nextNumber('SO', sellCreated),
        seller_user_id: seller.id,
        matching_policy_id: matchingPolicyId,
        original_coin_amount: amount,
        remaining_coin_amount: '0',
        reserved_coin_amount: '0',
        completed_coin_amount: isCompleted ? amount : '0',
        cancelled_coin_amount: isCompleted ? '0' : amount,
        minimum_trade_amount: String(Math.max(1000, Number(amount) / 5)),
        min_split_ratio_bps_snapshot: 2000,
        status: isCompleted ? 'COMPLETED' : 'CANCELLED',
        created_at: sellCreated,
        completed_at: isCompleted ? endedAt : null,
        cancelled_at: isCompleted ? null : endedAt,
      });
      buyRows.push({
        id: buyOrderId,
        order_number: nextNumber('BO', buyCreated),
        buyer_user_id: buyer.id,
        coin_amount: amount,
        status: isCompleted
          ? 'COMPLETED'
          : outcome === 'TIMEOUT'
            ? 'EXPIRED'
            : 'CANCELLED',
        match_type: 'EXACT',
        matched_coin_amount: amount,
        created_at: buyCreated,
        matched_at: at,
        completed_at: isCompleted ? endedAt : null,
        cancelled_at: !isCompleted && outcome !== 'TIMEOUT' ? endedAt : null,
        expired_at: outcome === 'TIMEOUT' ? endedAt : null,
      });
      requestRows.push({
        id: requestId,
        buy_order_id: buyOrderId,
        sell_order_id: sellOrderId,
        buyer_user_id: buyer.id,
        seller_user_id: seller.id,
        requested_coin_amount: amount,
        match_type: 'EXACT',
        status: 'ACCEPTED',
        origin,
        expires_at: plus(buyCreated, minutes(10)),
        accepted_at: plus(at, -seconds(5)),
        created_at: plus(buyCreated, seconds(10)),
      });
      const isReported = outcome !== 'TIMEOUT' && outcome !== 'CANCELLED';
      tradeRows.push({
        id: tradeId,
        trade_number: nextNumber('TO', at),
        buy_order_id: buyOrderId,
        sell_order_id: sellOrderId,
        trade_request_id: requestId,
        buyer_user_id: buyer.id,
        seller_user_id: seller.id,
        seller_bank_account_id: account.id,
        seller_bank_code: account.number.startsWith('5555')
          ? '004'
          : HIST_BANK_CODE,
        seller_account_number: account.number,
        seller_account_holder_name: seller.name,
        coin_amount: amount,
        payment_amount: amount,
        status: isCompleted ? 'COMPLETED' : 'CANCELLED',
        buyer_payment_timeout_seconds: 300,
        buyer_payment_due_at: plus(at, seconds(300)),
        seller_confirmation_timeout_seconds: 180,
        seller_confirmation_due_at: isReported
          ? plus(reported, seconds(180))
          : null,
        buyer_reported_paid_at: isReported ? reported : null,
        seller_confirmed_at: outcome === 'COMPLETED' ? confirmed : null,
        coin_transfer_started_at: isCompleted
          ? plus(endedAt, -seconds(5))
          : null,
        coin_transferred_at: isCompleted ? endedAt : null,
        completed_at: isCompleted ? endedAt : null,
        cancelled_at: isCompleted ? null : endedAt,
        cancellation_reason:
          outcome === 'TIMEOUT'
            ? '입금 시간 초과로 미입금 확정'
            : outcome === 'CANCELLED'
              ? '구매자 취소'
              : !isCompleted
                ? '분쟁 판결로 취소'
                : null,
        created_at: at,
      });
      if (origin === 'MATCHING') {
        attemptRows.push({
          buy_order_id: buyOrderId,
          sell_order_id: sellOrderId,
          trade_id: tradeId,
          result: 'MATCHED',
          attempted_at: plus(buyCreated, seconds(5)),
        });
      }

      event(tradeId, TradeEventCode.TRADE_CREATED, at, 'SYSTEM');
      if (isReported)
        event(
          tradeId,
          TradeEventCode.BUYER_REPORTED_PAYMENT,
          reported,
          'BUYER',
          buyer.id,
        );
      if (outcome === 'COMPLETED') {
        event(
          tradeId,
          TradeEventCode.SELLER_CONFIRMED_PAYMENT,
          confirmed,
          'SELLER',
          seller.id,
        );
        event(tradeId, TradeEventCode.TRADE_COMPLETED, endedAt, 'SYSTEM');
      } else if (outcome === 'TIMEOUT') {
        event(
          tradeId,
          TradeEventCode.BUYER_PAYMENT_TIMED_OUT,
          plus(at, seconds(300)),
          'SYSTEM',
        );
        event(
          tradeId,
          TradeEventCode.UNPAID_CONFIRMED,
          endedAt,
          'SELLER',
          seller.id,
        );
        event(tradeId, TradeEventCode.TRADE_CANCELLED, endedAt, 'SYSTEM');
      } else if (outcome === 'CANCELLED') {
        event(
          tradeId,
          TradeEventCode.TRADE_CANCELLED,
          endedAt,
          'BUYER',
          buyer.id,
        );
      } else {
        if (outcome === 'SELLER_TIMEOUT') {
          event(
            tradeId,
            TradeEventCode.SELLER_CONFIRMATION_TIMED_OUT,
            disputeAt,
            'SYSTEM',
          );
        }
        const admin = random.chance(0.5)
          ? ctx.adminIds.admin01
          : ctx.adminIds.admin02;
        event(
          tradeId,
          TradeEventCode.BUYER_OPENED_DISPUTE,
          disputeAt,
          'BUYER',
          buyer.id,
        );
        event(
          tradeId,
          TradeEventCode.DISPUTE_ASSIGNED,
          assignedAt,
          'ADMIN',
          admin,
        );
        event(
          tradeId,
          isCompleted
            ? TradeEventCode.ADMIN_FORCE_COMPLETED
            : TradeEventCode.ADMIN_FORCE_CANCELLED,
          resolvedAt,
          'ADMIN',
          admin,
        );
        disputeRows.push({
          dispute_number: nextNumber('TD', disputeAt),
          trade_id: tradeId,
          reason_code:
            outcome === 'SELLER_TIMEOUT'
              ? TradeDisputeReasonCode.SELLER_CONFIRMATION_TIMEOUT
              : random.pick([
                  TradeDisputeReasonCode.NOT_RECEIVED,
                  TradeDisputeReasonCode.FALSE_REPORT,
                  TradeDisputeReasonCode.WRONG_AMOUNT,
                  TradeDisputeReasonCode.SELLER_NO_CONFIRM,
                ]),
          status: 'RESOLVED',
          requested_by_user_id: buyer.id,
          assigned_admin_user_id: admin,
          resolution: isCompleted
            ? TradeDisputeResolution.FORCE_COMPLETE
            : TradeDisputeResolution.FORCE_CANCEL,
          resolution_reason: isCompleted
            ? '입금 내역 확인 — 거래 완료'
            : '입금 확인 불가 — 거래 취소',
          requested_at: disputeAt,
          assigned_at: assignedAt,
          resolved_at: resolvedAt,
          created_at: disputeAt,
        });
      }

      // 같은 판매 주문에 먼저 왔다가 거절·만료된 요청
      if (random.chance(0.15)) {
        let other = random.pick(pool);
        while (other.id === seller.id || other.id === buyer.id)
          other = random.pick(pool);
        const otherBuyId = randomUUID();
        const requestedAt = plus(sellCreated, minutes(random.int(1, 5)));
        const isRejected = random.chance(0.6);
        const decidedAt = plus(
          requestedAt,
          isRejected ? seconds(random.int(20, 300)) : minutes(10),
        );
        buyRows.push({
          id: otherBuyId,
          order_number: nextNumber('BO', requestedAt),
          buyer_user_id: other.id,
          coin_amount: amount,
          status: 'CANCELLED',
          match_type: 'EXACT',
          matched_coin_amount: null,
          created_at: requestedAt,
          matched_at: null,
          completed_at: null,
          cancelled_at: decidedAt,
          expired_at: null,
        });
        requestRows.push({
          id: randomUUID(),
          buy_order_id: otherBuyId,
          sell_order_id: sellOrderId,
          buyer_user_id: other.id,
          seller_user_id: seller.id,
          requested_coin_amount: amount,
          match_type: 'EXACT',
          status: isRejected ? 'REJECTED' : 'EXPIRED',
          origin: random.chance(0.5) ? 'MATCHING' : 'MARKET',
          expires_at: plus(requestedAt, minutes(10)),
          rejected_at: isRejected ? decidedAt : null,
          rejection_reason_code: isRejected
            ? random.pick(Object.values(TradeRequestRejectionReason))
            : null,
          expired_at: isRejected ? null : decidedAt,
          created_at: requestedAt,
        });
      }
      // 매칭 상대를 못 찾고 만료된 구매 주문
      if (random.chance(0.1)) {
        const loner = random.pick(pool);
        const lonerBuyId = randomUUID();
        const lonerAt = plus(at, -minutes(random.int(30, 300)));
        buyRows.push({
          id: lonerBuyId,
          order_number: nextNumber('BO', lonerAt),
          buyer_user_id: loner.id,
          coin_amount: String(random.int(50, 100) * 10_000),
          status: 'EXPIRED',
          match_type: null,
          matched_coin_amount: null,
          created_at: lonerAt,
          matched_at: null,
          completed_at: null,
          cancelled_at: null,
          expired_at: plus(lonerAt, minutes(10)),
        });
        attemptRows.push({
          buy_order_id: lonerBuyId,
          sell_order_id: null,
          trade_id: null,
          result: 'NO_MATCH',
          reason_code: random.pick([
            'NO_ELIGIBLE_SELL_ORDER',
            'NO_ELIGIBLE_SELL_ORDER',
            'MAX_REMATCH_EXCEEDED',
            'SELLER_BANK_ACCOUNT_UNAVAILABLE',
          ]),
          attempted_at: plus(lonerAt, seconds(30)),
        });
      }
    }
  }

  // ───────── 업체 연결·충전·환전·수수료 ─────────
  const linkRows: Row[] = [];
  const exchangeRows: Row[] = [];
  const intentRows: Row[] = [];
  const accrualRows: Row[] = [];
  const traders = users.filter((user) => user.isTradable && user.approvedAt);
  const policyRepository = dataSource.getRepository(PartnerFeePolicyEntity);

  for (const [code, linkCount] of [
    ['SAMPLESHOP', 70],
    ['DEMOMALL', 35],
  ] as const) {
    const partner = ctx.partners[code];
    const policies = await policyRepository.find({
      where: { partnerId: partner.partnerId, isActive: true },
    });
    const links = traders.slice(0, linkCount).map((user) => {
      const from = user.approvedAt!.getTime();
      const linkedAt = new Date(from + random.next() * (cap.getTime() - from));
      const row = {
        id: randomUUID(),
        user_id: user.id,
        partner_id: partner.partnerId,
        partner_user_key: `hist-${user.loginId}`,
        status: 'ACTIVE',
        linked_at: linkedAt,
        created_at: linkedAt,
      };
      linkRows.push(row);
      return row;
    });

    for (const day of days) {
      const scale = code === 'SAMPLESHOP' ? 1 : 0.5;
      const count =
        Math.round(
          (isToday(day)
            ? random.int(3, 6)
            : isRecent(day)
              ? random.int(4, 12)
              : random.int(0, 3)) * scale,
        ) || (isRecent(day) ? 1 : 0);
      for (let index = 0; index < count; index += 1) {
        const at = timeIn(day);
        if (!at) continue;
        const candidates = links.filter((link) => link.linked_at < at);
        if (candidates.length === 0) continue;
        const link = random.pick(candidates);
        const type = random.chance(0.65)
          ? PartnerExchangeType.CHARGE
          : PartnerExchangeType.REDEEM;
        const isFailed = random.chance(0.05) && !(isRecent(day) && index === 0);
        const amount = String(random.int(1, 40) * 5_000);
        const exchangeId = randomUUID();
        const requestedAt = plus(at, -seconds(4));
        const intentCreated = plus(at, -minutes(random.int(1, 5)));
        const applicable = policies.filter(
          (policy) =>
            policy.effectiveFrom <= at &&
            (!policy.effectiveTo || policy.effectiveTo > at),
        );
        const policy = selectApplicableFeePolicy(
          applicable,
          type === PartnerExchangeType.CHARGE
            ? PartnerFeeTarget.CHARGE
            : PartnerFeeTarget.REDEEM,
        );
        const fee = policy
          ? calculateTotalFee({
              grossAmount: amount,
              feeRateBps: policy.feeRateBps,
              fixedFeeAmount: policy.fixedFeeAmount,
              roundingRule: policy.roundingRule,
            })
          : { percentageFeeAmount: '0', totalFeeAmount: '0' };
        const ptx = `ptx-hist-${random.hex(10)}`;
        exchangeRows.push({
          id: exchangeId,
          exchange_number: `${type === PartnerExchangeType.CHARGE ? 'PEX-C' : 'PEX-R'}-${at.getTime()}-${random.hex(8)}`,
          idempotency_key: `hist-${exchangeId}`,
          user_partner_link_id: link.id,
          user_id: link.user_id,
          partner_id: partner.partnerId,
          partner_asset_id: partner.assetId,
          partner_client_id: partner.clientId,
          exchange_type: type,
          amount,
          status: isFailed
            ? PartnerExchangeStatus.FAILED_CONFIRMED
            : PartnerExchangeStatus.COMPLETED,
          partner_transaction_id: ptx,
          external_result_status: isFailed
            ? PartnerExternalResultStatus.FAILED
            : PartnerExternalResultStatus.SUCCEEDED,
          external_result_at: at,
          requested_at: requestedAt,
          asset_locked_at: plus(requestedAt, seconds(1)),
          partner_processing_at: plus(requestedAt, seconds(2)),
          completed_at: isFailed ? null : at,
          failed_at: isFailed ? at : null,
          failure_code: isFailed ? 'PARTNER_REJECTED' : null,
          failure_message: isFailed ? '업체 포인트 한도 초과' : null,
          created_at: requestedAt,
        });
        intentRows.push({
          id: randomUUID(),
          partner_id: partner.partnerId,
          partner_client_id: partner.clientId,
          external_order_id: `hist-${exchangeId.slice(0, 18)}`,
          partner_user_key: link.partner_user_key,
          exchange_type: type,
          amount,
          fee_amount: fee.totalFeeAmount,
          total_debit: amount,
          fee_policy_id: policy?.id ?? null,
          amount_locked_at: intentCreated,
          asset_code: 'POINT',
          return_origin: 'http://localhost:5176',
          status: isFailed
            ? PartnerPaymentIntentStatus.FAILED
            : PartnerPaymentIntentStatus.COMPLETED,
          expires_at: plus(intentCreated, minutes(10)),
          authorized_user_id: link.user_id,
          partner_exchange_id: exchangeId,
          authorized_at: requestedAt,
          completed_at: isFailed ? null : at,
          failed_at: isFailed ? at : null,
          created_at: intentCreated,
        });
        if (!isFailed && policy) {
          accrualRows.push({
            partner_id: partner.partnerId,
            partner_exchange_id: exchangeId,
            fee_policy_id: policy.id,
            exchange_type: type,
            gross_amount: amount,
            fee_rate_bps: policy.feeRateBps,
            fixed_fee_amount: policy.fixedFeeAmount,
            percentage_fee_amount: fee.percentageFeeAmount,
            total_fee_amount: fee.totalFeeAmount,
            status: PartnerFeeAccrualStatus.ACCRUED,
            accrued_at: at,
          });
        }
        // 결제창까지 왔다가 그만둔 인텐트
        if (random.chance(0.1)) {
          const abandonedAt = plus(at, -minutes(random.int(10, 120)));
          const isExpired = random.chance(0.6);
          intentRows.push({
            id: randomUUID(),
            partner_id: partner.partnerId,
            partner_client_id: partner.clientId,
            external_order_id: `hist-x-${randomUUID().slice(0, 18)}`,
            partner_user_key: link.partner_user_key,
            exchange_type: type,
            amount,
            fee_amount: null,
            total_debit: null,
            fee_policy_id: null,
            amount_locked_at: null,
            asset_code: 'POINT',
            return_origin: 'http://localhost:5176',
            status: isExpired
              ? PartnerPaymentIntentStatus.EXPIRED
              : PartnerPaymentIntentStatus.CANCELLED,
            expires_at: plus(abandonedAt, minutes(10)),
            authorized_user_id: null,
            partner_exchange_id: null,
            authorized_at: null,
            completed_at: null,
            failed_at: null,
            created_at: abandonedAt,
          });
        }
      }
    }
  }

  await dataSource.transaction(async (manager) => {
    await insertRows(
      manager,
      'users',
      userRows.map((row) => ({
        suspended_at: null,
        suspension_reason: null,
        suspended_by_user_id: null,
        ...row,
      })),
    );
    await insertRows(manager, 'user_profiles', profileRows);
    await insertRows(
      manager,
      'user_roles',
      users.map((user) => ({
        user_id: user.id,
        role: 'USER',
        status: 'ACTIVE',
      })),
    );
    await insertRows(
      manager,
      'user_coin_wallets',
      users.map((user) => ({ user_id: user.id })),
    );
    await insertRows(
      manager,
      'user_bank_accounts',
      accountRows.map((row) => ({ retired_at: null, ...row })),
    );
    await insertRows(manager, 'user_bank_accounts', changedAccountRows);
    await insertRows(manager, 'sell_orders', sellRows);
    await insertRows(manager, 'buy_orders', buyRows);
    await insertRows(
      manager,
      'trade_requests',
      requestRows.map((row) => ({
        rejected_at: null,
        rejection_reason_code: null,
        expired_at: null,
        accepted_at: null,
        ...row,
      })),
    );
    await insertRows(manager, 'trades', tradeRows);
    await insertRows(
      manager,
      'matching_attempts',
      attemptRows.map((row) => ({ reason_code: null, ...row })),
    );
    await insertRows(manager, 'trade_events', eventRows);
    await insertRows(manager, 'trade_disputes', disputeRows);
    await insertRows(manager, 'user_partner_links', linkRows);
    await insertRows(manager, 'partner_exchanges', exchangeRows);
    await insertRows(manager, 'partner_payment_intents', intentRows);
    await insertRows(manager, 'partner_fee_accruals', accrualRows);
    // 오늘 실서비스 흐름의 번호가 이력과 겹치지 않게 시퀀스를 올린다
    for (const [key, value] of counters) {
      const [prefix, yyyymmdd] = key.split(':');
      await manager.query(
        `INSERT INTO order_number_sequences (prefix, yyyymmdd, last_value) VALUES ($1, $2, $3)
         ON CONFLICT (prefix, yyyymmdd) DO UPDATE
           SET last_value = GREATEST(order_number_sequences.last_value, EXCLUDED.last_value)`,
        [prefix, yyyymmdd, value],
      );
    }
  });

  return {
    users: users.length,
    trades: tradeRows.length,
    disputes: disputeRows.length,
    partnerExchanges: exchangeRows.length,
  };
}
