import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

import { DashboardPeriodQueryDto } from './dto/dashboard-query.dto';
import { MemberDashboardSummaryResponseDto } from './dto/member-dashboard-summary-response.dto';
import {
  resolveDashboardRange,
  type DashboardWindow,
} from './utils/dashboard-range.util';
import { ratioBps } from './utils/ratio.util';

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
}
