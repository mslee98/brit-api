import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

import { KST_TIME_ZONE } from '../../common/utils/kst-range.util';
import { MAX_REF_IDS } from './dashboard.constants';
import { MEMBER_HEALTH_THRESHOLDS } from './dashboard-thresholds';
import { DashboardSignalUnit } from './domain/enums/dashboard-signal-unit.enum';
import { MemberTopRank } from './domain/enums/member-top-rank.enum';
import { MemberHealthSignalId } from './domain/enums/member-health-signal-id.enum';
import {
  DashboardPeriodQueryDto,
  DashboardSeriesQueryDto,
  MEMBER_TOP_DEFAULT_LIMIT,
  MemberDashboardTopQueryDto,
} from './dto/dashboard-query.dto';
import {
  DashboardBreakdownItemDto,
  MemberDashboardBreakdownsResponseDto,
} from './dto/member-dashboard-breakdowns-response.dto';
import {
  MemberDashboardHealthResponseDto,
  MemberHealthSignalDto,
} from './dto/member-dashboard-health-response.dto';
import { MemberDashboardTopResponseDto } from './dto/member-dashboard-top-response.dto';
import { MemberDashboardSeriesResponseDto } from './dto/member-dashboard-series-response.dto';
import { MemberDashboardLiveResponseDto } from './dto/member-dashboard-live-response.dto';
import { MemberDashboardSummaryResponseDto } from './dto/member-dashboard-summary-response.dto';
import {
  resolveDashboardBuckets,
  resolveDashboardRange,
  type DashboardWindow,
} from './utils/dashboard-range.util';
import { evaluateSignalLevel } from './utils/dashboard-signal.util';
import { kstBucketKeySql } from './utils/dashboard-sql.util';
import { ratioBps } from './utils/ratio.util';

/** Coin 이체가 이보다 오래 걸리면 멈춘 거래로 본다 (AD-R8) */
const TRANSFER_STUCK_MS = 30 * 60 * 1000;

type MemberLiveRow = {
  matching_count: number;
  matching_coin: string;
  seller_response_pending: number;
  market_count: number;
  market_remaining: string;
  waiting_buyer_payment: number;
  waiting_seller_confirmation: number;
  coin_transferring: number;
  payment_timeout: number;
  disputed: number;
  disputes_unassigned: number;
};

/** 한 구간의 문제 신호 원재료 (M1 summary에 없는 것) */
type MemberHealthRow = {
  match_total: number;
  match_success: number;
  request_accepted: number;
  request_decided: number;
  duration_median: string | null;
  created_to_reported: string | null;
  reported_to_confirmed: string | null;
  confirmed_to_completed: string | null;
};

/** M5 분류 이름 — SQL 한 번(UNION ALL)으로 받아 응답 필드로 나눈다 */
type BreakdownDimension =
  | 'tradeCancellationReasons'
  | 'disputeReasons'
  | 'disputeResolutions'
  | 'matchFailureReasons'
  | 'sellerRejectionReasons'
  | 'tradeRequestOutcomes'
  | 'tradeOrigins';

type BreakdownRow = {
  dimension: BreakdownDimension;
  key: string;
  count: number;
  coin_amount: string | null;
};

type DisputeHandlingRow = {
  resolve_median: string | null;
  unassigned_median: string | null;
  repeat_members: number;
};

/**
 * M6 기준별 (회원, 거래) 행 SQL. 기간 조건은 $1·$2. 금액은 거래 Coin.
 * DISPUTE·CANCEL은 구매자·판매자 둘 다 센다.
 */
const TOP_SOURCE_SQL: Record<MemberTopRank, string> = {
  BUY: `
    SELECT t.buyer_user_id AS user_id, t.coin_amount
    FROM trades t
    WHERE t.status::text = 'COMPLETED' AND t.completed_at >= $1 AND t.completed_at < $2`,
  SELL: `
    SELECT t.seller_user_id AS user_id, t.coin_amount
    FROM trades t
    WHERE t.status::text = 'COMPLETED' AND t.completed_at >= $1 AND t.completed_at < $2`,
  DISPUTE: `
    SELECT v.user_id, t.coin_amount
    FROM trade_disputes d
    JOIN trades t ON t.id = d.trade_id
    CROSS JOIN LATERAL (VALUES (t.buyer_user_id), (t.seller_user_id)) AS v(user_id)
    WHERE d.requested_at >= $1 AND d.requested_at < $2`,
  CANCEL: `
    SELECT v.user_id, t.coin_amount
    FROM trades t
    CROSS JOIN LATERAL (VALUES (t.buyer_user_id), (t.seller_user_id)) AS v(user_id)
    WHERE t.status::text = 'CANCELLED' AND t.cancelled_at >= $1 AND t.cancelled_at < $2`,
};

/** 금액 기준이면 금액→건수, 건수 기준이면 건수→금액. 같으면 user_id (결과 고정) */
const TOP_SORT_COLUMNS: Record<MemberTopRank, readonly string[]> = {
  BUY: ['coin_amount', 'count'],
  SELL: ['coin_amount', 'count'],
  DISPUTE: ['count', 'coin_amount'],
  CANCEL: ['count', 'coin_amount'],
};

/** 숫자 열(bigint·int)로 정렬하도록 테이블 별칭을 붙인다 — 바깥 SELECT의 ::text 별칭으로 정렬하지 않게 */
function topOrderSql(rank: MemberTopRank, alias: string): string {
  return [...TOP_SORT_COLUMNS[rank], 'user_id']
    .map((column) =>
      column === 'user_id' ? `${alias}.user_id` : `${alias}.${column} DESC`,
    )
    .join(', ');
}

type SeriesMetric = 'completed' | 'created' | 'cancelled' | 'disputes';

type SeriesRow = {
  bucket: string;
  metric: SeriesMetric;
  count: number;
  coin_amount: string | null;
  payment_amount: string | null;
};

/** 한 구간의 회원 대시보드 값. 금액은 ::text로 받은 문자열 */
type MemberSummaryRow = {
  completed_count: number;
  completed_coin: string;
  completed_payment: string;
  created_count: number;
  cancelled_count: number;
  payment_timed_out: number;
  seller_confirm_timed_out: number;
  traders: number;
  buyers: number;
  sellers: number;
  buy_created_count: number;
  buy_created_coin: string;
  sell_listed_count: number;
  sell_listed_coin: string;
  buy_expired: number;
  buy_cancelled: number;
  disputes_opened: number;
  disputes_resolved: number;
  members_submitted: number;
  members_approved: number;
  members_rejected: number;
  members_suspended: number;
  bank_change_requested: number;
};

/**
 * 회원 대시보드 집계 (p0-admin-dashboard.md §3). 읽기 전용 SQL만 쓰고 타 모듈 Repository를 주입하지 않는다.
 * 기간 조건은 `col >= $1 AND col < $2` — 컬럼에 함수를 씌우지 않는다.
 */
@Injectable()
export class MemberDashboardService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  /** M1 — 이용 규모 · 실패 합계 · 분쟁 합계 · 회원 흐름 */
  async getSummary(
    query: DashboardPeriodQueryDto,
    now = new Date(),
  ): Promise<MemberDashboardSummaryResponseDto> {
    const resolved = resolveDashboardRange(query.period, query.date, now);
    const [current, previous] = await Promise.all([
      this.querySummary(resolved.current),
      resolved.previous
        ? this.querySummary(resolved.previous)
        : Promise.resolve(null),
    ]);

    const count = (pick: (row: MemberSummaryRow) => number) => ({
      value: Number(pick(current)),
      previous: previous ? Number(pick(previous)) : null,
    });
    const amount = (pick: (row: MemberSummaryRow) => string) => ({
      value: pick(current),
      previous: previous ? pick(previous) : null,
    });
    const disputeRate = (row: MemberSummaryRow) =>
      ratioBps(BigInt(row.disputes_opened), BigInt(row.created_count));

    return {
      ...resolved.response,
      asOf: now.toISOString(),
      trades: {
        completed: {
          count: count((r) => r.completed_count),
          coinAmount: amount((r) => r.completed_coin),
          paymentAmount: amount((r) => r.completed_payment),
        },
        created: { count: count((r) => r.created_count) },
        cancelled: { count: count((r) => r.cancelled_count) },
        paymentTimedOut: { count: count((r) => r.payment_timed_out) },
        sellerConfirmTimedOut: {
          count: count((r) => r.seller_confirm_timed_out),
        },
        traders: count((r) => r.traders),
        buyers: count((r) => r.buyers),
        sellers: count((r) => r.sellers),
      },
      orders: {
        buyCreated: {
          count: count((r) => r.buy_created_count),
          coinAmount: amount((r) => r.buy_created_coin),
        },
        sellListed: {
          count: count((r) => r.sell_listed_count),
          coinAmount: amount((r) => r.sell_listed_coin),
        },
        buyExpired: { count: count((r) => r.buy_expired) },
        buyCancelled: { count: count((r) => r.buy_cancelled) },
      },
      disputes: {
        opened: count((r) => r.disputes_opened),
        resolved: count((r) => r.disputes_resolved),
        rateBps: {
          value: disputeRate(current),
          previous: previous ? disputeRate(previous) : null,
        },
      },
      members: {
        submitted: count((r) => r.members_submitted),
        approved: count((r) => r.members_approved),
        rejected: count((r) => r.members_rejected),
        suspended: count((r) => r.members_suspended),
        bankChangeRequested: count((r) => r.bank_change_requested),
      },
    };
  }

  /** 지표마다 독립 서브쿼리 — 각자 자기 기간 컬럼 인덱스를 탄다 */
  private async querySummary(
    window: DashboardWindow,
  ): Promise<MemberSummaryRow> {
    const rows = await this.dataSource.query<MemberSummaryRow[]>(
      `
      WITH completed AS (
        SELECT t.buyer_user_id, t.seller_user_id, t.coin_amount, t.payment_amount
        FROM trades t
        WHERE t.status::text = 'COMPLETED'
          AND t.completed_at >= $1 AND t.completed_at < $2
      ),
      timed_out AS (
        SELECT e.event_code::text AS event_code, COUNT(DISTINCT e.trade_id)::int AS count
        FROM trade_events e
        WHERE e.event_code::text IN ('BUYER_PAYMENT_TIMED_OUT', 'SELLER_CONFIRMATION_TIMED_OUT')
          AND e.created_at >= $1 AND e.created_at < $2
        GROUP BY e.event_code
      )
      SELECT
        (SELECT COUNT(*) FROM completed)::int AS completed_count,
        (SELECT COALESCE(SUM(coin_amount), 0) FROM completed)::text AS completed_coin,
        (SELECT COALESCE(SUM(payment_amount), 0) FROM completed)::text AS completed_payment,
        (SELECT COUNT(DISTINCT u) FROM completed,
          LATERAL (VALUES (buyer_user_id), (seller_user_id)) AS v(u))::int AS traders,
        (SELECT COUNT(DISTINCT buyer_user_id) FROM completed)::int AS buyers,
        (SELECT COUNT(DISTINCT seller_user_id) FROM completed)::int AS sellers,
        (SELECT COUNT(*) FROM trades t
          WHERE t.created_at >= $1 AND t.created_at < $2)::int AS created_count,
        (SELECT COUNT(*) FROM trades t
          WHERE t.status::text = 'CANCELLED'
            AND t.cancelled_at >= $1 AND t.cancelled_at < $2)::int AS cancelled_count,
        COALESCE((SELECT count FROM timed_out
          WHERE event_code = 'BUYER_PAYMENT_TIMED_OUT'), 0)::int AS payment_timed_out,
        COALESCE((SELECT count FROM timed_out
          WHERE event_code = 'SELLER_CONFIRMATION_TIMED_OUT'), 0)::int AS seller_confirm_timed_out,
        (SELECT COUNT(*) FROM buy_orders b
          WHERE b.created_at >= $1 AND b.created_at < $2)::int AS buy_created_count,
        (SELECT COALESCE(SUM(b.coin_amount), 0) FROM buy_orders b
          WHERE b.created_at >= $1 AND b.created_at < $2)::text AS buy_created_coin,
        (SELECT COUNT(*) FROM sell_orders s
          WHERE s.created_at >= $1 AND s.created_at < $2)::int AS sell_listed_count,
        (SELECT COALESCE(SUM(s.original_coin_amount), 0) FROM sell_orders s
          WHERE s.created_at >= $1 AND s.created_at < $2)::text AS sell_listed_coin,
        (SELECT COUNT(*) FROM buy_orders b
          WHERE b.status::text = 'EXPIRED'
            AND b.expired_at >= $1 AND b.expired_at < $2)::int AS buy_expired,
        (SELECT COUNT(*) FROM buy_orders b
          WHERE b.status::text = 'CANCELLED'
            AND b.cancelled_at >= $1 AND b.cancelled_at < $2)::int AS buy_cancelled,
        (SELECT COUNT(*) FROM trade_disputes d
          WHERE d.requested_at >= $1 AND d.requested_at < $2)::int AS disputes_opened,
        (SELECT COUNT(*) FROM trade_disputes d
          WHERE d.status::text = 'RESOLVED'
            AND d.resolved_at >= $1 AND d.resolved_at < $2)::int AS disputes_resolved,
        (SELECT COUNT(*) FROM users u
          WHERE u.registration_submitted_at >= $1 AND u.registration_submitted_at < $2)::int AS members_submitted,
        (SELECT COUNT(*) FROM users u
          WHERE u.approved_at >= $1 AND u.approved_at < $2)::int AS members_approved,
        (SELECT COUNT(*) FROM users u
          WHERE u.rejected_at >= $1 AND u.rejected_at < $2)::int AS members_rejected,
        (SELECT COUNT(*) FROM users u
          WHERE u.suspended_at >= $1 AND u.suspended_at < $2)::int AS members_suspended,
        (SELECT COUNT(*) FROM user_bank_accounts a
          WHERE a.replaces_bank_account_id IS NOT NULL
            AND a.requested_at >= $1 AND a.requested_at < $2)::int AS bank_change_requested
      `,
      [window.start, window.end],
    );
    return rows[0];
  }

  /** M2 — 지금 상태. 30분 경계는 인자로 넘겨 now()에 묶지 않는다 */
  async getLive(now = new Date()): Promise<MemberDashboardLiveResponseDto> {
    const [rows, transferStuck] = await Promise.all([
      this.dataSource.query<MemberLiveRow[]>(
        `
      SELECT
        (SELECT COUNT(*) FROM buy_orders b
          WHERE b.status::text IN ('MATCHING', 'REQUEST_PENDING'))::int AS matching_count,
        (SELECT COALESCE(SUM(b.coin_amount - COALESCE(b.matched_coin_amount, 0)), 0) FROM buy_orders b
          WHERE b.status::text IN ('MATCHING', 'REQUEST_PENDING'))::text AS matching_coin,
        (SELECT COUNT(*) FROM trade_requests r
          WHERE r.status::text = 'PENDING_SELLER')::int AS seller_response_pending,
        (SELECT COUNT(*) FROM sell_orders s
          WHERE s.status::text IN ('OPEN', 'PARTIALLY_MATCHED'))::int AS market_count,
        (SELECT COALESCE(SUM(s.remaining_coin_amount), 0) FROM sell_orders s
          WHERE s.status::text IN ('OPEN', 'PARTIALLY_MATCHED'))::text AS market_remaining,
        (SELECT COUNT(*) FROM trades t
          WHERE t.status::text = 'WAITING_BUYER_PAYMENT')::int AS waiting_buyer_payment,
        (SELECT COUNT(*) FROM trades t
          WHERE t.status::text = 'WAITING_SELLER_CONFIRMATION')::int AS waiting_seller_confirmation,
        (SELECT COUNT(*) FROM trades t
          WHERE t.status::text = 'COIN_TRANSFERRING')::int AS coin_transferring,
        (SELECT COUNT(*) FROM trades t
          WHERE t.status::text = 'PAYMENT_TIMEOUT')::int AS payment_timeout,
        (SELECT COUNT(*) FROM trades t
          WHERE t.status::text = 'DISPUTED')::int AS disputed,
        (SELECT COUNT(*) FROM trade_disputes d
          WHERE d.status::text = 'OPEN_UNASSIGNED')::int AS disputes_unassigned
      `,
      ),
      this.queryTransferStuck(now),
    ]);
    const row = rows[0];
    return {
      asOf: now.toISOString(),
      matching: {
        count: Number(row.matching_count),
        coinAmount: row.matching_coin,
      },
      sellerResponsePending: { count: Number(row.seller_response_pending) },
      market: {
        count: Number(row.market_count),
        remainingCoinAmount: row.market_remaining,
      },
      tradesInProgress: {
        WAITING_BUYER_PAYMENT: Number(row.waiting_buyer_payment),
        WAITING_SELLER_CONFIRMATION: Number(row.waiting_seller_confirmation),
        COIN_TRANSFERRING: Number(row.coin_transferring),
      },
      stuck: {
        paymentTimeout: Number(row.payment_timeout),
        disputed: Number(row.disputed),
        disputesUnassigned: Number(row.disputes_unassigned),
        transferOver30m: transferStuck,
      },
    };
  }

  /** 지금 Coin 이체가 30분 넘게 끝나지 않은 거래 (M2 · M4 TRANSFER_STUCK) */
  private async queryTransferStuck(
    now: Date,
  ): Promise<{ count: number; tradeIds: string[] }> {
    const rows = await this.dataSource.query<
      { count: number; trade_ids: string[] | null }[]
    >(
      `
      SELECT COUNT(*)::int AS count,
        (array_agg(t.id::text ORDER BY t.coin_transfer_started_at))[1:${MAX_REF_IDS}] AS trade_ids
      FROM trades t
      WHERE t.status::text = 'COIN_TRANSFERRING'
        AND t.coin_transfer_started_at < $1
      `,
      [new Date(now.getTime() - TRANSFER_STUCK_MS)],
    );
    return {
      count: Number(rows[0]?.count ?? 0),
      tradeIds: rows[0]?.trade_ids ?? [],
    };
  }

  /** M4 — 문제 신호 · 퍼널 · 단계별 시간 */
  async getHealth(
    query: DashboardPeriodQueryDto,
    now = new Date(),
  ): Promise<MemberDashboardHealthResponseDto> {
    const resolved = resolveDashboardRange(query.period, query.date, now);
    const [
      summary,
      previousSummary,
      health,
      previousHealth,
      transferStuck,
      funnel,
    ] = await Promise.all([
      this.querySummary(resolved.current),
      resolved.previous
        ? this.querySummary(resolved.previous)
        : Promise.resolve(null),
      this.queryHealth(resolved.current),
      resolved.previous
        ? this.queryHealth(resolved.previous)
        : Promise.resolve(null),
      this.queryTransferStuck(now),
      this.queryFunnel(resolved.current),
    ]);

    /** 분자·분모 → bps 신호 */
    const ratioSignal = (
      id: MemberHealthSignalId,
      pick: (s: MemberSummaryRow, h: MemberHealthRow) => [bigint, bigint],
    ): MemberHealthSignalDto => {
      const [numerator, denominator] = pick(summary, health);
      const previousPair =
        previousSummary && previousHealth
          ? pick(previousSummary, previousHealth)
          : null;
      return toSignal(
        id,
        DashboardSignalUnit.BPS,
        ratioBps(numerator, denominator),
        previousPair ? ratioBps(previousPair[0], previousPair[1]) : null,
        numerator.toString(),
        denominator.toString(),
      );
    };

    const signals: MemberHealthSignalDto[] = [
      ratioSignal(MemberHealthSignalId.MATCH_SUCCESS_RATE, (_, h) => [
        BigInt(h.match_success),
        BigInt(h.match_total),
      ]),
      ratioSignal(MemberHealthSignalId.DEMAND_SUPPLY_RATIO, (s) => [
        BigInt(s.buy_created_coin),
        BigInt(s.sell_listed_coin),
      ]),
      ratioSignal(MemberHealthSignalId.SELLER_ACCEPT_RATE, (_, h) => [
        BigInt(h.request_accepted),
        BigInt(h.request_decided),
      ]),
      ratioSignal(MemberHealthSignalId.PAYMENT_TIMEOUT_RATE, (s) => [
        BigInt(s.payment_timed_out),
        BigInt(s.created_count),
      ]),
      ratioSignal(MemberHealthSignalId.DISPUTE_RATE, (s) => [
        BigInt(s.disputes_opened),
        BigInt(s.created_count),
      ]),
      toSignal(
        MemberHealthSignalId.TRADE_DURATION_MEDIAN,
        DashboardSignalUnit.SECONDS,
        toSeconds(health.duration_median),
        previousHealth ? toSeconds(previousHealth.duration_median) : null,
        null,
        null,
      ),
      toSignal(
        MemberHealthSignalId.TRANSFER_STUCK,
        DashboardSignalUnit.COUNT,
        transferStuck.count,
        null,
        String(transferStuck.count),
        null,
      ),
    ];

    const median = (
      pick: (h: MemberHealthRow) => string | null,
    ): { value: number | null; previous: number | null } => ({
      value: toSeconds(pick(health)),
      previous: previousHealth ? toSeconds(pick(previousHealth)) : null,
    });

    return {
      ...resolved.response,
      asOf: now.toISOString(),
      signals,
      funnel,
      stageMedians: {
        createdToReported: median((h) => h.created_to_reported),
        reportedToConfirmed: median((h) => h.reported_to_confirmed),
        confirmedToCompleted: median((h) => h.confirmed_to_completed),
      },
      matchAttempts: {
        value: Number(health.match_total),
        previous: previousHealth ? Number(previousHealth.match_total) : null,
      },
    };
  }

  /** 매칭 성공률 · 판매자 수락률 · 완료 거래 시간 중앙값 */
  private async queryHealth(window: DashboardWindow): Promise<MemberHealthRow> {
    const rows = await this.dataSource.query<MemberHealthRow[]>(
      `
      WITH completed AS (
        SELECT t.created_at, t.buyer_reported_paid_at, t.seller_confirmed_at, t.completed_at
        FROM trades t
        WHERE t.status::text = 'COMPLETED'
          AND t.completed_at >= $1 AND t.completed_at < $2
      )
      SELECT
        (SELECT COUNT(*) FROM matching_attempts m
          WHERE m.result::text <> 'SUGGESTED'
            AND m.attempted_at >= $1 AND m.attempted_at < $2)::int AS match_total,
        (SELECT COUNT(*) FROM matching_attempts m
          WHERE m.result::text = 'MATCHED'
            AND m.attempted_at >= $1 AND m.attempted_at < $2)::int AS match_success,
        (SELECT COUNT(*) FROM trade_requests r
          WHERE r.status::text = 'ACCEPTED'
            AND r.accepted_at >= $1 AND r.accepted_at < $2)::int AS request_accepted,
        (SELECT COUNT(*) FROM trade_requests r
          WHERE (r.status::text = 'ACCEPTED' AND r.accepted_at >= $1 AND r.accepted_at < $2)
             OR (r.status::text = 'REJECTED' AND r.rejected_at >= $1 AND r.rejected_at < $2)
             OR (r.status::text = 'EXPIRED' AND r.expired_at >= $1 AND r.expired_at < $2))::int AS request_decided,
        (SELECT percentile_cont(0.5) WITHIN GROUP (
          ORDER BY extract(epoch FROM completed_at - created_at)) FROM completed)::text AS duration_median,
        (SELECT percentile_cont(0.5) WITHIN GROUP (
          ORDER BY extract(epoch FROM buyer_reported_paid_at - created_at)) FROM completed
          WHERE buyer_reported_paid_at IS NOT NULL)::text AS created_to_reported,
        (SELECT percentile_cont(0.5) WITHIN GROUP (
          ORDER BY extract(epoch FROM seller_confirmed_at - buyer_reported_paid_at)) FROM completed
          WHERE buyer_reported_paid_at IS NOT NULL AND seller_confirmed_at IS NOT NULL)::text AS reported_to_confirmed,
        (SELECT percentile_cont(0.5) WITHIN GROUP (
          ORDER BY extract(epoch FROM completed_at - seller_confirmed_at)) FROM completed
          WHERE seller_confirmed_at IS NOT NULL)::text AS confirmed_to_completed
      `,
      [window.start, window.end],
    );
    return rows[0];
  }

  /**
   * 기간 내 생성된 구매 주문 코호트 (지금 상태까지). 거래는 구매 주문당 하나(ux_trades_buy_order_id).
   * '매칭됨'은 거래 요청이나 거래가 생긴 주문 — 요청 없이 바로 거래가 된 경로도 단계가 줄지 않게.
   */
  private async queryFunnel(
    window: DashboardWindow,
  ): Promise<MemberDashboardHealthResponseDto['funnel']> {
    const rows = await this.dataSource.query<
      {
        buy_orders: number;
        matched: number;
        trade_created: number;
        payment_reported: number;
        completed: number;
      }[]
    >(
      `
      SELECT COUNT(*)::int AS buy_orders,
        (COUNT(*) FILTER (WHERE t.id IS NOT NULL OR EXISTS (
          SELECT 1 FROM trade_requests r WHERE r.buy_order_id = b.id)))::int AS matched,
        COUNT(t.id)::int AS trade_created,
        (COUNT(t.id) FILTER (WHERE t.buyer_reported_paid_at IS NOT NULL))::int AS payment_reported,
        (COUNT(t.id) FILTER (WHERE t.status::text = 'COMPLETED'))::int AS completed
      FROM buy_orders b
      LEFT JOIN trades t ON t.buy_order_id = b.id
      WHERE b.created_at >= $1 AND b.created_at < $2
      `,
      [window.start, window.end],
    );
    const row = rows[0];
    return {
      buyOrders: Number(row?.buy_orders ?? 0),
      matched: Number(row?.matched ?? 0),
      tradeCreated: Number(row?.trade_created ?? 0),
      paymentReported: Number(row?.payment_reported ?? 0),
      completed: Number(row?.completed ?? 0),
    };
  }

  /** M5 — 사유·결말·경로별 (기간 내) + 분쟁 처리 시간 · 반복 분쟁 회원 */
  async getBreakdowns(
    query: DashboardPeriodQueryDto,
    now = new Date(),
  ): Promise<MemberDashboardBreakdownsResponseDto> {
    const resolved = resolveDashboardRange(query.period, query.date, now);
    const [breakdownRows, handling, previousHandling] = await Promise.all([
      this.queryBreakdowns(resolved.current),
      this.queryDisputeHandling(resolved.current),
      resolved.previous
        ? this.queryDisputeHandling(resolved.previous)
        : Promise.resolve(null),
    ]);

    const lists: Record<BreakdownDimension, DashboardBreakdownItemDto[]> = {
      tradeCancellationReasons: [],
      disputeReasons: [],
      disputeResolutions: [],
      matchFailureReasons: [],
      sellerRejectionReasons: [],
      tradeRequestOutcomes: [],
      tradeOrigins: [],
    };
    for (const row of breakdownRows) {
      lists[row.dimension].push({
        key: row.key,
        count: Number(row.count),
        ...(row.coin_amount === null ? {} : { coinAmount: row.coin_amount }),
      });
    }
    for (const list of Object.values(lists)) {
      list.sort((a, b) => b.count - a.count || a.key.localeCompare(b.key));
    }

    return {
      ...resolved.response,
      asOf: now.toISOString(),
      ...lists,
      disputeHandling: {
        resolveMedianSeconds: {
          value: toSeconds(handling.resolve_median),
          previous: previousHandling
            ? toSeconds(previousHandling.resolve_median)
            : null,
        },
        unassignedMedianSeconds: {
          value: toSeconds(handling.unassigned_median),
          previous: previousHandling
            ? toSeconds(previousHandling.unassigned_median)
            : null,
        },
      },
      repeatDisputeMembers: {
        value: Number(handling.repeat_members),
        previous: previousHandling
          ? Number(previousHandling.repeat_members)
          : null,
      },
    };
  }

  /** 분류마다 같은 열(dimension, key, count, coin_amount)로 UNION ALL — 한 번에 받는다 */
  private queryBreakdowns(window: DashboardWindow): Promise<BreakdownRow[]> {
    return this.dataSource.query<BreakdownRow[]>(
      `
      SELECT 'tradeCancellationReasons' AS dimension,
        COALESCE(t.cancellation_reason, 'UNKNOWN') AS key,
        COUNT(*)::int AS count, SUM(t.coin_amount)::text AS coin_amount
      FROM trades t
      WHERE t.status::text = 'CANCELLED'
        AND t.cancelled_at >= $1 AND t.cancelled_at < $2
      GROUP BY 2
      UNION ALL
      SELECT 'disputeReasons', COALESCE(d.reason_code, 'UNKNOWN'),
        COUNT(*)::int, SUM(t.coin_amount)::text
      FROM trade_disputes d
      JOIN trades t ON t.id = d.trade_id
      WHERE d.requested_at >= $1 AND d.requested_at < $2
      GROUP BY 2
      UNION ALL
      SELECT 'disputeResolutions', COALESCE(d.resolution::text, 'UNKNOWN'),
        COUNT(*)::int, SUM(t.coin_amount)::text
      FROM trade_disputes d
      JOIN trades t ON t.id = d.trade_id
      WHERE d.status::text = 'RESOLVED'
        AND d.resolved_at >= $1 AND d.resolved_at < $2
      GROUP BY 2
      UNION ALL
      SELECT 'matchFailureReasons', COALESCE(m.reason_code, 'UNKNOWN'),
        COUNT(*)::int, NULL
      FROM matching_attempts m
      WHERE m.result::text = 'NO_MATCH'
        AND m.attempted_at >= $1 AND m.attempted_at < $2
      GROUP BY 2
      UNION ALL
      SELECT 'sellerRejectionReasons', COALESCE(r.rejection_reason_code::text, 'UNKNOWN'),
        COUNT(*)::int, NULL
      FROM trade_requests r
      WHERE r.status::text = 'REJECTED'
        AND r.rejected_at >= $1 AND r.rejected_at < $2
      GROUP BY 2
      UNION ALL
      SELECT 'tradeRequestOutcomes', r.status::text,
        COUNT(*)::int, SUM(r.requested_coin_amount)::text
      FROM trade_requests r
      WHERE r.created_at >= $1 AND r.created_at < $2
      GROUP BY 2
      UNION ALL
      SELECT 'tradeOrigins', COALESCE(r.origin::text, 'LEGACY'),
        COUNT(*)::int, SUM(t.coin_amount)::text
      FROM trades t
      LEFT JOIN trade_requests r ON r.id = t.trade_request_id
      WHERE t.status::text = 'COMPLETED'
        AND t.completed_at >= $1 AND t.completed_at < $2
      GROUP BY 2
      `,
      [window.start, window.end],
    );
  }

  /** 분쟁 처리 시간 중앙값 · 기간 내 분쟁 2건 이상 회원 수 */
  private async queryDisputeHandling(
    window: DashboardWindow,
  ): Promise<DisputeHandlingRow> {
    const rows = await this.dataSource.query<DisputeHandlingRow[]>(
      `
      SELECT
        (SELECT percentile_cont(0.5) WITHIN GROUP (
          ORDER BY extract(epoch FROM d.resolved_at - d.requested_at))
          FROM trade_disputes d
          WHERE d.status::text = 'RESOLVED'
            AND d.resolved_at >= $1 AND d.resolved_at < $2)::text AS resolve_median,
        (SELECT percentile_cont(0.5) WITHIN GROUP (
          ORDER BY extract(epoch FROM d.assigned_at - d.requested_at))
          FROM trade_disputes d
          WHERE d.assigned_at IS NOT NULL
            AND d.requested_at >= $1 AND d.requested_at < $2)::text AS unassigned_median,
        (SELECT COUNT(*) FROM (
          SELECT v.user_id
          FROM trade_disputes d
          JOIN trades t ON t.id = d.trade_id
          CROSS JOIN LATERAL (VALUES (t.buyer_user_id), (t.seller_user_id)) AS v(user_id)
          WHERE d.requested_at >= $1 AND d.requested_at < $2
          GROUP BY v.user_id
          HAVING COUNT(DISTINCT d.id) >= 2
        ) repeat)::int AS repeat_members
      `,
      [window.start, window.end],
    );
    return rows[0];
  }

  /** M3 — 버킷별 완료·생성·취소·분쟁 접수. 지표마다 자기 시각 컬럼으로 버킷을 나눈다 */
  async getSeries(
    query: DashboardSeriesQueryDto,
    now = new Date(),
  ): Promise<MemberDashboardSeriesResponseDto> {
    const { window, keys } = resolveDashboardBuckets(
      query.bucket,
      query.from,
      query.to,
      now,
    );
    const rows = await this.dataSource.query<SeriesRow[]>(
      `
      SELECT ${kstBucketKeySql('t.completed_at', '$3')} AS bucket, 'completed' AS metric,
        COUNT(*)::int AS count,
        SUM(t.coin_amount)::text AS coin_amount,
        SUM(t.payment_amount)::text AS payment_amount
      FROM trades t
      WHERE t.status::text = 'COMPLETED'
        AND t.completed_at >= $1 AND t.completed_at < $2
      GROUP BY 1
      UNION ALL
      SELECT ${kstBucketKeySql('t.created_at', '$3')}, 'created', COUNT(*)::int, NULL, NULL
      FROM trades t
      WHERE t.created_at >= $1 AND t.created_at < $2
      GROUP BY 1
      UNION ALL
      SELECT ${kstBucketKeySql('t.cancelled_at', '$3')}, 'cancelled', COUNT(*)::int, NULL, NULL
      FROM trades t
      WHERE t.status::text = 'CANCELLED'
        AND t.cancelled_at >= $1 AND t.cancelled_at < $2
      GROUP BY 1
      UNION ALL
      SELECT ${kstBucketKeySql('d.requested_at', '$3')}, 'disputes', COUNT(*)::int, NULL, NULL
      FROM trade_disputes d
      WHERE d.requested_at >= $1 AND d.requested_at < $2
      GROUP BY 1
      `,
      [window.start, window.end, query.bucket.toLowerCase()],
    );

    const buckets = new Map(
      keys.map((key) => [
        key,
        {
          key,
          completedCount: 0,
          completedCoinAmount: '0',
          paymentAmount: '0',
          createdCount: 0,
          cancelledCount: 0,
          disputesOpened: 0,
        },
      ]),
    );
    for (const row of rows) {
      const bucket = buckets.get(row.bucket);
      if (!bucket) {
        continue;
      }
      const count = Number(row.count);
      switch (row.metric) {
        case 'completed':
          bucket.completedCount = count;
          bucket.completedCoinAmount = row.coin_amount ?? '0';
          bucket.paymentAmount = row.payment_amount ?? '0';
          break;
        case 'created':
          bucket.createdCount = count;
          break;
        case 'cancelled':
          bucket.cancelledCount = count;
          break;
        case 'disputes':
          bucket.disputesOpened = count;
          break;
      }
    }

    return {
      bucket: query.bucket,
      from: query.from,
      to: query.to,
      timezone: KST_TIME_ZONE,
      asOf: now.toISOString(),
      items: [...buckets.values()],
    };
  }

  /** M6 — 회원별 상위 N + 기간 내 첫 거래 회원 수 */
  async getTop(
    query: MemberDashboardTopQueryDto,
    now = new Date(),
  ): Promise<MemberDashboardTopResponseDto> {
    const resolved = resolveDashboardRange(query.period, query.date, now);
    const window = resolved.current;
    const limit = query.limit ?? MEMBER_TOP_DEFAULT_LIMIT;

    const [items, newTraderRows] = await Promise.all([
      this.dataSource.query<
        {
          user_id: string;
          name: string | null;
          login_id: string;
          count: number;
          coin_amount: string;
          first_trade_in_range: boolean;
        }[]
      >(
        `
        WITH source AS (${TOP_SOURCE_SQL[query.rank]}),
        ranked AS (
          SELECT agg.user_id, agg.count, agg.coin_amount
          FROM (
            SELECT user_id, COUNT(*)::int AS count, SUM(coin_amount) AS coin_amount
            FROM source
            GROUP BY user_id
          ) agg
          ORDER BY ${topOrderSql(query.rank, 'agg')}
          LIMIT $3
        )
        SELECT r.user_id::text AS user_id, p.name, u.login_id,
          r.count, r.coin_amount::text AS coin_amount,
          NOT EXISTS (
            SELECT 1 FROM trades e
            WHERE e.status::text = 'COMPLETED' AND e.completed_at < $1
              AND (e.buyer_user_id = r.user_id OR e.seller_user_id = r.user_id)
          ) AND EXISTS (
            SELECT 1 FROM trades e
            WHERE e.status::text = 'COMPLETED' AND e.completed_at >= $1 AND e.completed_at < $2
              AND (e.buyer_user_id = r.user_id OR e.seller_user_id = r.user_id)
          ) AS first_trade_in_range
        FROM ranked r
        JOIN users u ON u.id = r.user_id
        LEFT JOIN user_profiles p ON p.user_id = r.user_id
        ORDER BY ${topOrderSql(query.rank, 'r')}
        `,
        [window.start, window.end, limit],
      ),
      this.dataSource.query<{ count: number }[]>(
        `
        SELECT COUNT(*)::int AS count FROM (
          SELECT v.user_id, MIN(t.completed_at) AS first_completed_at
          FROM trades t
          CROSS JOIN LATERAL (VALUES (t.buyer_user_id), (t.seller_user_id)) AS v(user_id)
          WHERE t.status::text = 'COMPLETED' AND t.completed_at < $2
          GROUP BY v.user_id
        ) firsts
        WHERE firsts.first_completed_at >= $1
        `,
        [window.start, window.end],
      ),
    ]);

    return {
      ...resolved.response,
      asOf: now.toISOString(),
      rank: query.rank,
      items: items.map((row) => ({
        userId: row.user_id,
        name: row.name,
        loginId: row.login_id,
        count: Number(row.count),
        coinAmount: row.coin_amount,
        firstTradeInRange: row.first_trade_in_range,
      })),
      newTraders: Number(newTraderRows[0]?.count ?? 0),
    };
  }
}

function toSignal(
  id: MemberHealthSignalId,
  unit: DashboardSignalUnit,
  value: number | null,
  previous: number | null,
  numerator: string | null,
  denominator: string | null,
): MemberHealthSignalDto {
  const threshold = MEMBER_HEALTH_THRESHOLDS[id];
  return {
    id,
    unit,
    value,
    previous,
    level: evaluateSignalLevel(value, previous, threshold),
    threshold,
    numerator,
    denominator,
  };
}

/** percentile_cont 문자열 → 초 버림, 표본 없으면 null */
function toSeconds(median: string | null): number | null {
  return median == null ? null : Math.floor(Number(median));
}
