import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

import {
  PARTNER_EXCHANGE_JOB_ABNORMAL_RETRY_ATTEMPTS,
  PARTNER_EXCHANGE_JOB_WORKER_EXCEPTION,
} from '../partners/domain/constants/partner-exchange-job.constants';
import { PartnerSettlementCycle } from '../partners/domain/enums/partner-settlement-cycle.enum';
import { FeeRoundingRule } from '../partners/domain/enums/fee-rounding-rule.enum';
import { PartnerStatus } from '../partners/domain/enums/partner-status.enum';
import { KST_TIME_ZONE } from '../../common/utils/kst-range.util';
import { MAX_REF_IDS } from './dashboard.constants';
import { DashboardCheckLevel } from './domain/enums/dashboard-check-level.enum';
import { PartnerIntegrityCheckId } from './domain/enums/partner-integrity-check-id.enum';
import { PartnerJobAbnormalKind } from './domain/enums/partner-job-abnormal-kind.enum';
import { PartnerRankingSort } from './domain/enums/partner-ranking-sort.enum';
import {
  DashboardPeriodQueryDto,
  PartnerDashboardRankingQueryDto,
  PartnerDashboardSeriesQueryDto,
  PartnerDashboardSummaryQueryDto,
} from './dto/dashboard-query.dto';
import {
  LimitedPolicyContractRatesDto,
  LimitedPolicyItemDto,
  PartnerDashboardLimitedPoliciesResponseDto,
} from './dto/partner-dashboard-limited-policies-response.dto';
import {
  PartnerDashboardRankingResponseDto,
  PartnerRankingItemDto,
} from './dto/partner-dashboard-ranking-response.dto';
import {
  PartnerDashboardReceivablesResponseDto,
  PartnerReceivableItemDto,
} from './dto/partner-dashboard-receivables-response.dto';
import {
  PartnerDashboardJobsResponseDto,
  PartnerJobAbnormalCountsDto,
  PartnerJobAbnormalItemDto,
} from './dto/partner-dashboard-jobs-response.dto';
import { PartnerDashboardSeriesResponseDto } from './dto/partner-dashboard-series-response.dto';
import {
  PartnerDashboardIntegrityResponseDto,
  PartnerIntegrityCheckDto,
  PartnerIntegrityItemDto,
} from './dto/partner-dashboard-integrity-response.dto';
import {
  PartnerDashboardRatesResponseDto,
  PartnerRateDto,
} from './dto/partner-dashboard-rates-response.dto';
import { PartnerDashboardSummaryResponseDto } from './dto/partner-dashboard-summary-response.dto';
import {
  dashboardBucketKey,
  resolveDashboardBuckets,
  resolveDashboardRange,
  type DashboardWindow,
} from './utils/dashboard-range.util';
import {
  applicablePolicyAt,
  contractPolicyAt,
  evaluatePartnerPolicies,
  isExchangeTarget,
  isLimitedPolicy,
  targetsOf,
  type ExchangeTarget,
  type PolicySnapshot,
} from './utils/fee-policy-timeline.util';
import { kstBucketKeySql } from './utils/dashboard-sql.util';
import { groupBy } from './utils/group-by.util';
import { ratioBps } from './utils/ratio.util';
import {
  addRankingAccumulator,
  compareBigintDesc,
  compareRanking,
  creditUsageBps,
  emptyRankingAccumulator,
  toRankingFigures,
  type RankingAccumulator,
} from './utils/partner-ranking.util';
import {
  summarizePromotionDiscount,
  type LimitedAccrualRow,
} from './utils/promotion-discount.util';

const DAY_MS = 24 * 60 * 60 * 1000;

const LEVEL_RANK: Record<DashboardCheckLevel, number> = {
  CRITICAL: 0,
  WARNING: 1,
  INFO: 2,
};

/** 수수료 누락·계산 불일치를 보는 최근 기간 */
const INTEGRITY_LOOKBACK_MS = 90 * 24 * 60 * 60 * 1000;

const INTEGRITY_LEVELS: Record<PartnerIntegrityCheckId, DashboardCheckLevel> = {
  FEE_MISSING: DashboardCheckLevel.CRITICAL,
  NO_POLICY_NOW: DashboardCheckLevel.CRITICAL,
  NO_POLICY_SOON: DashboardCheckLevel.CRITICAL,
  CALC_MISMATCH: DashboardCheckLevel.CRITICAL,
  ZERO_RATE_CONTRACT: DashboardCheckLevel.CRITICAL,
  SHADOWED_POLICY: DashboardCheckLevel.WARNING,
  LIMITED_ABOVE_CONTRACT: DashboardCheckLevel.WARNING,
  LIMITED_ENDING_SOON: DashboardCheckLevel.INFO,
  SETTLEMENT_POLICY_REVIEW: DashboardCheckLevel.WARNING,
};
/** 응답 순서: 위험 → 주의 → 알림 */
const INTEGRITY_ORDER = Object.values(PartnerIntegrityCheckId).sort(
  (a, b) => LEVEL_RANK[INTEGRITY_LEVELS[a]] - LEVEL_RANK[INTEGRITY_LEVELS[b]],
);

type PolicyRow = PolicySnapshot;

type IntegrityRow = { partner_id: string; count: number; ref_ids: string[] };

type JobAbnormalRow = {
  partner_id: string;
  partner_name: string;
  failed: number;
  manual_review: number;
  retrying: number;
  paused: number;
  oldest_since: Date;
  refs: Array<{
    exchangeId: string;
    jobId: string;
    kind: PartnerJobAbnormalKind;
    lastErrorCode: string | null;
    attemptCount: number;
    since: string;
  }>;
};

/** 한 구간의 기간 값 (이번·직전 두 번 계산해 {value, previous}로 묶는다) */
type SummaryWindowValues = {
  accrued: bigint;
  accruedCount: number;
  grossAmount: bigint;
  feeByType: Record<ExchangeTarget, bigint>;
  percentagePart: bigint;
  fixedPart: bigint;
  voided: bigint;
  limitedGross: bigint;
  limitedFee: bigint;
  unclassifiedCount: number;
  unclassifiedGross: bigint;
  unclassifiedFee: bigint;
  promotionDiscount: bigint;
  promotionUnknownCount: number;
  promotionUnknownGross: bigint;
  completedCount: Record<ExchangeTarget, number>;
  completedAmount: Record<ExchangeTarget, bigint>;
  failedCount: Record<ExchangeTarget, number>;
  durationMedianSeconds: number | null;
  activeUsers: number;
  newLinks: number;
};

type FeeRow = {
  partner_id: string;
  exchange_type: string;
  fee: string;
  gross: string;
  count: number;
  percentage_part: string;
  fixed_part: string;
  voided: string;
  limited_gross: string;
  limited_fee: string;
  unclassified_count: number;
  unclassified_gross: string;
  unclassified_fee: string;
};

type ExchangeRow = {
  partner_id: string;
  exchange_type: string;
  completed_count: number;
  completed_amount: string;
  failed_count: number;
};

type LimitedRow = {
  partner_id: string;
  fee_policy_id: string;
  accrued_at: Date;
  gross_amount: string;
  total_fee_amount: string;
  contract_fee_rate_bps: number | null;
  contract_fixed_fee_amount: string | null;
  contract_rounding_rule: string | null;
};

/**
 * 업체 대시보드 집계 (p0-admin-dashboard.md §4). 읽기 전용 SQL만 쓰고 타 모듈 Repository를 주입하지 않는다.
 * 금액은 SQL에서 ::text로 받아 bigint로 계산한다.
 */
@Injectable()
export class PartnerDashboardService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  async getSummary(
    query: PartnerDashboardSummaryQueryDto,
    now = new Date(),
  ): Promise<PartnerDashboardSummaryResponseDto> {
    const resolved = resolveDashboardRange(query.period, query.date, now);
    const partnerId = query.partnerId ?? null;

    const [current, previous, reconciliation, intents, linkedTotal] =
      await Promise.all([
        this.loadWindow(resolved.current, partnerId),
        resolved.previous
          ? this.loadWindow(resolved.previous, partnerId)
          : Promise.resolve(null),
        this.loadReconciliationRequired(partnerId),
        this.loadIntents(resolved.current, partnerId),
        this.countActiveLinks(partnerId),
      ]);

    const amount = (pick: (v: SummaryWindowValues) => bigint) => ({
      value: pick(current).toString(),
      previous: previous ? pick(previous).toString() : null,
    });
    const count = (pick: (v: SummaryWindowValues) => number) => ({
      value: pick(current),
      previous: previous ? pick(previous) : null,
    });
    const effectiveRate = (v: SummaryWindowValues) =>
      v.grossAmount === 0n
        ? null
        : Number((v.accrued * 10000n) / v.grossAmount);
    const avgFee = (v: SummaryWindowValues) =>
      v.accruedCount === 0
        ? null
        : (v.accrued / BigInt(v.accruedCount)).toString();

    const exchangeType = (type: ExchangeTarget) => ({
      completedCount: count((v) => v.completedCount[type]),
      completedAmount: amount((v) => v.completedAmount[type]),
      failedCount: count((v) => v.failedCount[type]),
      reconciliationRequired: reconciliation[type],
    });

    return {
      ...resolved.response,
      asOf: now.toISOString(),
      partnerId,
      fees: {
        accrued: amount((v) => v.accrued),
        byType: {
          CHARGE: current.feeByType.CHARGE.toString(),
          REDEEM: current.feeByType.REDEEM.toString(),
        },
        contractBasis: amount((v) => v.accrued + v.promotionDiscount),
        promotionDiscount: amount((v) => v.promotionDiscount),
        promotionDiscountUnknown: {
          count: current.promotionUnknownCount,
          grossAmount: current.promotionUnknownGross.toString(),
        },
        unclassified: {
          count: current.unclassifiedCount,
          grossAmount: current.unclassifiedGross.toString(),
          fee: current.unclassifiedFee.toString(),
        },
        limitedPolicyShare: {
          grossAmount: current.limitedGross.toString(),
          fee: current.limitedFee.toString(),
        },
        percentagePart: current.percentagePart.toString(),
        fixedPart: current.fixedPart.toString(),
        voided: amount((v) => v.voided),
        effectiveRateBps: {
          value: effectiveRate(current),
          previous: previous ? effectiveRate(previous) : null,
          weighted: partnerId === null,
        },
        avgFeePerExchange: {
          value: avgFee(current),
          previous: previous ? avgFee(previous) : null,
        },
      },
      exchanges: {
        CHARGE: exchangeType('CHARGE'),
        REDEEM: exchangeType('REDEEM'),
        netFlow: amount(
          (v) => v.completedAmount.CHARGE - v.completedAmount.REDEEM,
        ),
        durationMedianSeconds: {
          value: current.durationMedianSeconds,
          previous: previous ? previous.durationMedianSeconds : null,
        },
      },
      intents,
      users: {
        active: count((v) => v.activeUsers),
        linkedTotal,
        newLinks: count((v) => v.newLinks),
      },
    };
  }

  private async loadWindow(
    window: DashboardWindow,
    partnerId: string | null,
  ): Promise<SummaryWindowValues> {
    const [
      feeRows,
      limitedRows,
      exchangeRows,
      duration,
      activeUsers,
      newLinks,
    ] = await Promise.all([
      this.queryFees(window, partnerId),
      this.queryLimitedAccruals(window, partnerId),
      this.queryExchanges(window, partnerId),
      this.queryDurationMedian(window, partnerId),
      this.queryActiveUsers(window, partnerId),
      this.queryNewLinks(window, partnerId),
    ]);

    const values: SummaryWindowValues = {
      accrued: 0n,
      accruedCount: 0,
      grossAmount: 0n,
      feeByType: { CHARGE: 0n, REDEEM: 0n },
      percentagePart: 0n,
      fixedPart: 0n,
      voided: 0n,
      limitedGross: 0n,
      limitedFee: 0n,
      unclassifiedCount: 0,
      unclassifiedGross: 0n,
      unclassifiedFee: 0n,
      promotionDiscount: 0n,
      promotionUnknownCount: 0,
      promotionUnknownGross: 0n,
      completedCount: { CHARGE: 0, REDEEM: 0 },
      completedAmount: { CHARGE: 0n, REDEEM: 0n },
      failedCount: { CHARGE: 0, REDEEM: 0 },
      durationMedianSeconds: duration,
      activeUsers,
      newLinks,
    };

    for (const row of feeRows) {
      const fee = BigInt(row.fee);
      values.accrued += fee;
      values.accruedCount += Number(row.count);
      values.grossAmount += BigInt(row.gross);
      if (isExchangeTarget(row.exchange_type)) {
        values.feeByType[row.exchange_type] += fee;
      }
      values.percentagePart += BigInt(row.percentage_part);
      values.fixedPart += BigInt(row.fixed_part);
      values.voided += BigInt(row.voided);
      values.limitedGross += BigInt(row.limited_gross);
      values.limitedFee += BigInt(row.limited_fee);
      values.unclassifiedCount += Number(row.unclassified_count);
      values.unclassifiedGross += BigInt(row.unclassified_gross);
      values.unclassifiedFee += BigInt(row.unclassified_fee);
    }

    const discount = summarizePromotionDiscount(
      limitedRows.map(toLimitedAccrualRow),
    );
    values.promotionDiscount = discount.discount;
    values.promotionUnknownCount = discount.unknownCount;
    values.promotionUnknownGross = discount.unknownGrossAmount;

    for (const row of exchangeRows) {
      if (!isExchangeTarget(row.exchange_type)) {
        continue;
      }
      values.completedCount[row.exchange_type] += Number(row.completed_count);
      values.completedAmount[row.exchange_type] += BigInt(row.completed_amount);
      values.failedCount[row.exchange_type] += Number(row.failed_count);
    }
    return values;
  }

  /** 수수료 합계 — VOID 제외, 기간 한정·구분 불가 몫 포함 (§4.1) */
  private queryFees(
    window: DashboardWindow,
    partnerId: string | null,
  ): Promise<FeeRow[]> {
    return this.dataSource.query<FeeRow[]>(
      `
      SELECT a.partner_id AS partner_id, a.exchange_type::text AS exchange_type,
        COALESCE(SUM(a.total_fee_amount) FILTER (WHERE a.status::text <> 'VOID'), 0)::text AS fee,
        COALESCE(SUM(a.gross_amount) FILTER (WHERE a.status::text <> 'VOID'), 0)::text AS gross,
        (COUNT(*) FILTER (WHERE a.status::text <> 'VOID'))::int AS count,
        COALESCE(SUM(a.percentage_fee_amount) FILTER (WHERE a.status::text <> 'VOID'), 0)::text AS percentage_part,
        COALESCE(SUM(a.fixed_fee_amount) FILTER (WHERE a.status::text <> 'VOID'), 0)::text AS fixed_part,
        COALESCE(SUM(a.total_fee_amount) FILTER (WHERE a.status::text = 'VOID'), 0)::text AS voided,
        COALESCE(SUM(a.gross_amount) FILTER (
          WHERE a.status::text <> 'VOID' AND p.is_active AND p.effective_to IS NOT NULL), 0)::text AS limited_gross,
        COALESCE(SUM(a.total_fee_amount) FILTER (
          WHERE a.status::text <> 'VOID' AND p.is_active AND p.effective_to IS NOT NULL), 0)::text AS limited_fee,
        (COUNT(*) FILTER (WHERE a.status::text <> 'VOID' AND NOT p.is_active))::int AS unclassified_count,
        COALESCE(SUM(a.gross_amount) FILTER (
          WHERE a.status::text <> 'VOID' AND NOT p.is_active), 0)::text AS unclassified_gross,
        COALESCE(SUM(a.total_fee_amount) FILTER (
          WHERE a.status::text <> 'VOID' AND NOT p.is_active), 0)::text AS unclassified_fee
      FROM partner_fee_accruals a
      JOIN partner_fee_policies p ON p.id = a.fee_policy_id
      WHERE a.accrued_at >= $1 AND a.accrued_at < $2
        AND ($3::uuid IS NULL OR a.partner_id = $3::uuid)
      GROUP BY a.partner_id, a.exchange_type
      `,
      [window.start, window.end, partnerId],
    );
  }

  /**
   * 기간 한정 정책으로 발생한 건 + 그 시각 계약 정책.
   * 계약 = 활성·종료일 없음·accrued_at 이전 시작. 대상 일치 → '전체' 순, 시작이 늦은 것 (selectApplicableFeePolicy와 같은 순서).
   */
  private queryLimitedAccruals(
    window: DashboardWindow,
    partnerId: string | null,
  ): Promise<LimitedRow[]> {
    return this.dataSource.query<LimitedRow[]>(
      `
      SELECT a.partner_id AS partner_id, a.fee_policy_id AS fee_policy_id,
        a.accrued_at AS accrued_at,
        a.gross_amount::text AS gross_amount,
        a.total_fee_amount::text AS total_fee_amount,
        c.fee_rate_bps AS contract_fee_rate_bps,
        c.fixed_fee_amount::text AS contract_fixed_fee_amount,
        c.rounding_rule::text AS contract_rounding_rule
      FROM partner_fee_accruals a
      JOIN partner_fee_policies p ON p.id = a.fee_policy_id
      LEFT JOIN LATERAL (
        SELECT cp.fee_rate_bps, cp.fixed_fee_amount, cp.rounding_rule
        FROM partner_fee_policies cp
        WHERE cp.partner_id = a.partner_id
          AND cp.is_active
          AND cp.effective_to IS NULL
          AND cp.effective_from <= a.accrued_at
          AND cp.fee_target::text IN (a.exchange_type::text, 'ALL')
        ORDER BY (cp.fee_target::text = a.exchange_type::text) DESC, cp.effective_from DESC, cp.created_at DESC
        LIMIT 1
      ) c ON true
      WHERE a.accrued_at >= $1 AND a.accrued_at < $2
        AND a.status::text <> 'VOID'
        AND p.is_active AND p.effective_to IS NOT NULL
        AND ($3::uuid IS NULL OR a.partner_id = $3::uuid)
      `,
      [window.start, window.end, partnerId],
    );
  }

  private queryExchanges(
    window: DashboardWindow,
    partnerId: string | null,
  ): Promise<ExchangeRow[]> {
    return this.dataSource.query<ExchangeRow[]>(
      `
      SELECT e.partner_id AS partner_id, e.exchange_type::text AS exchange_type,
        (COUNT(*) FILTER (WHERE e.status::text = 'COMPLETED'
          AND e.completed_at >= $1 AND e.completed_at < $2))::int AS completed_count,
        COALESCE(SUM(e.amount) FILTER (WHERE e.status::text = 'COMPLETED'
          AND e.completed_at >= $1 AND e.completed_at < $2), 0)::text AS completed_amount,
        (COUNT(*) FILTER (WHERE e.status::text = 'FAILED_CONFIRMED'
          AND e.failed_at >= $1 AND e.failed_at < $2))::int AS failed_count
      FROM partner_exchanges e
      WHERE ((e.completed_at >= $1 AND e.completed_at < $2)
          OR (e.failed_at >= $1 AND e.failed_at < $2))
        AND ($3::uuid IS NULL OR e.partner_id = $3::uuid)
      GROUP BY e.partner_id, e.exchange_type
      `,
      [window.start, window.end, partnerId],
    );
  }

  private async queryDurationMedian(
    window: DashboardWindow,
    partnerId: string | null,
  ): Promise<number | null> {
    const rows = await this.dataSource.query<{ median: string | null }[]>(
      `
      SELECT percentile_cont(0.5) WITHIN GROUP (
        ORDER BY extract(epoch FROM e.completed_at - e.requested_at))::text AS median
      FROM partner_exchanges e
      WHERE e.status::text = 'COMPLETED'
        AND e.completed_at >= $1 AND e.completed_at < $2
        AND ($3::uuid IS NULL OR e.partner_id = $3::uuid)
      `,
      [window.start, window.end, partnerId],
    );
    const median = rows[0]?.median;
    return median == null ? null : Math.floor(Number(median));
  }

  private async queryActiveUsers(
    window: DashboardWindow,
    partnerId: string | null,
  ): Promise<number> {
    const rows = await this.dataSource.query<{ count: number }[]>(
      `
      SELECT COUNT(DISTINCT e.user_id)::int AS count
      FROM partner_exchanges e
      WHERE e.status::text = 'COMPLETED'
        AND e.completed_at >= $1 AND e.completed_at < $2
        AND ($3::uuid IS NULL OR e.partner_id = $3::uuid)
      `,
      [window.start, window.end, partnerId],
    );
    return Number(rows[0]?.count ?? 0);
  }

  private async queryNewLinks(
    window: DashboardWindow,
    partnerId: string | null,
  ): Promise<number> {
    const rows = await this.dataSource.query<{ count: number }[]>(
      `
      SELECT COUNT(*)::int AS count
      FROM user_partner_links l
      WHERE l.linked_at >= $1 AND l.linked_at < $2
        AND ($3::uuid IS NULL OR l.partner_id = $3::uuid)
      `,
      [window.start, window.end, partnerId],
    );
    return Number(rows[0]?.count ?? 0);
  }

  /** 지금 결과 확인 대기 (기간 무관) */
  private async loadReconciliationRequired(
    partnerId: string | null,
  ): Promise<Record<ExchangeTarget, { count: number; amount: string }>> {
    const rows = await this.queryReconciliationRequired(partnerId);
    const totals = {
      CHARGE: { count: 0, amount: 0n },
      REDEEM: { count: 0, amount: 0n },
    };
    for (const row of rows) {
      if (isExchangeTarget(row.exchange_type)) {
        totals[row.exchange_type].count += Number(row.count);
        totals[row.exchange_type].amount += BigInt(row.amount);
      }
    }
    return {
      CHARGE: {
        count: totals.CHARGE.count,
        amount: totals.CHARGE.amount.toString(),
      },
      REDEEM: {
        count: totals.REDEEM.count,
        amount: totals.REDEEM.amount.toString(),
      },
    };
  }

  /** 지금 RECONCILIATION_REQUIRED — 업체·유형별 */
  private queryReconciliationRequired(partnerId: string | null): Promise<
    {
      partner_id: string;
      exchange_type: string;
      count: number;
      amount: string;
    }[]
  > {
    return this.dataSource.query(
      `
      SELECT e.partner_id AS partner_id, e.exchange_type::text AS exchange_type,
        COUNT(*)::int AS count,
        COALESCE(SUM(e.amount), 0)::text AS amount
      FROM partner_exchanges e
      WHERE e.status::text = 'RECONCILIATION_REQUIRED'
        AND ($1::uuid IS NULL OR e.partner_id = $1::uuid)
      GROUP BY e.partner_id, e.exchange_type
      `,
      [partnerId],
    );
  }

  /** 기간 내 생성된 Intent 코호트의 지금 상태 (D 전환율) */
  private async loadIntents(
    window: DashboardWindow,
    partnerId: string | null,
  ): Promise<PartnerDashboardSummaryResponseDto['intents']> {
    const rows = await this.dataSource.query<
      {
        created: number;
        authorized: number;
        completed: number;
        expired: number;
        cancelled: number;
        failed: number;
        missed_fee: string;
      }[]
    >(
      `
      SELECT COUNT(*)::int AS created,
        (COUNT(*) FILTER (WHERE i.authorized_at IS NOT NULL))::int AS authorized,
        (COUNT(*) FILTER (WHERE i.status::text = 'COMPLETED'))::int AS completed,
        (COUNT(*) FILTER (WHERE i.status::text = 'EXPIRED'))::int AS expired,
        (COUNT(*) FILTER (WHERE i.status::text = 'CANCELLED'))::int AS cancelled,
        (COUNT(*) FILTER (WHERE i.status::text = 'FAILED'))::int AS failed,
        COALESCE(SUM(i.fee_amount) FILTER (
          WHERE i.status::text IN ('EXPIRED', 'CANCELLED', 'FAILED')), 0)::text AS missed_fee
      FROM partner_payment_intents i
      WHERE i.created_at >= $1 AND i.created_at < $2
        AND ($3::uuid IS NULL OR i.partner_id = $3::uuid)
      `,
      [window.start, window.end, partnerId],
    );
    const row = rows[0];
    return {
      created: Number(row?.created ?? 0),
      authorized: Number(row?.authorized ?? 0),
      completed: Number(row?.completed ?? 0),
      expired: Number(row?.expired ?? 0),
      cancelled: Number(row?.cancelled ?? 0),
      failed: Number(row?.failed ?? 0),
      missedFeeEstimate: row?.missed_fee ?? '0',
    };
  }

  private async countActiveLinks(partnerId: string | null): Promise<number> {
    const rows = await this.dataSource.query<{ count: number }[]>(
      `
      SELECT COUNT(*)::int AS count
      FROM user_partner_links l
      WHERE l.status::text = 'ACTIVE'
        AND ($1::uuid IS NULL OR l.partner_id = $1::uuid)
      `,
      [partnerId],
    );
    return Number(rows[0]?.count ?? 0);
  }

  /** 수익 누락·정책 감시 (P5, 지금 기준) */
  async getIntegrity(
    now = new Date(),
  ): Promise<PartnerDashboardIntegrityResponseDto> {
    const since = new Date(now.getTime() - INTEGRITY_LOOKBACK_MS);
    const [partners, policies, missingRows, mismatchRows, reviewRows] =
      await Promise.all([
        this.loadPartners([PartnerStatus.ACTIVE, PartnerStatus.SUSPENDED]),
        this.loadPolicies(),
        this.dataSource.query<IntegrityRow[]>(
          `
        SELECT e.partner_id AS partner_id,
          COUNT(*)::int AS count,
          (array_agg(e.id::text ORDER BY e.completed_at DESC))[1:${MAX_REF_IDS}] AS ref_ids
        FROM partner_exchanges e
        LEFT JOIN partner_fee_accruals a ON a.partner_exchange_id = e.id
        WHERE e.status::text = 'COMPLETED'
          AND e.completed_at >= $1
          AND a.id IS NULL
        GROUP BY e.partner_id
        `,
          [since],
        ),
        this.dataSource.query<IntegrityRow[]>(
          `
        SELECT a.partner_id AS partner_id,
          COUNT(*)::int AS count,
          (array_agg(a.id::text ORDER BY a.accrued_at DESC))[1:${MAX_REF_IDS}] AS ref_ids
        FROM partner_fee_accruals a
        JOIN partner_fee_policies p ON p.id = a.fee_policy_id
        WHERE a.accrued_at >= $1
          AND (a.total_fee_amount <> a.percentage_fee_amount + a.fixed_fee_amount
            OR a.fee_rate_bps <> p.fee_rate_bps)
        GROUP BY a.partner_id
        `,
          [since],
        ),
        this.dataSource.query<IntegrityRow[]>(
          `
        SELECT sp.partner_id AS partner_id, 1 AS count, ARRAY[sp.id::text] AS ref_ids
        FROM partner_settlement_policies sp
        JOIN partners p ON p.id = sp.partner_id
        WHERE sp.is_current AND sp.requires_review
          AND p.status IN ('ACTIVE', 'SUSPENDED')
        `,
        ),
      ]);

    const nameOf = new Map(partners.map((p) => [p.id, p.name]));
    const checks = new Map<PartnerIntegrityCheckId, PartnerIntegrityCheckDto>();
    const add = (
      id: PartnerIntegrityCheckId,
      item: PartnerIntegrityItemDto,
      count = 1,
    ) => {
      const check = checks.get(id) ?? {
        id,
        level: INTEGRITY_LEVELS[id],
        count: 0,
        items: [],
      };
      check.count += count;
      check.items.push(item);
      checks.set(id, check);
    };

    for (const [id, rows] of [
      [PartnerIntegrityCheckId.FEE_MISSING, missingRows],
      [PartnerIntegrityCheckId.CALC_MISMATCH, mismatchRows],
      [PartnerIntegrityCheckId.SETTLEMENT_POLICY_REVIEW, reviewRows],
    ] as const) {
      for (const row of rows) {
        add(
          id,
          {
            partnerId: row.partner_id,
            partnerName: nameOf.get(row.partner_id) ?? '',
            target: null,
            refIds: row.ref_ids,
          },
          Number(row.count),
        );
      }
    }

    for (const partner of partners) {
      const findings = evaluatePartnerPolicies(
        partner.id,
        policies.filter((p) => p.partnerId === partner.id),
        now,
        partner.status === PartnerStatus.ACTIVE,
      );
      for (const finding of findings) {
        add(PartnerIntegrityCheckId[finding.id], {
          partnerId: partner.id,
          partnerName: partner.name,
          target: finding.target,
          refIds: finding.refIds,
        });
      }
    }

    return {
      asOf: now.toISOString(),
      checks: INTEGRITY_ORDER.flatMap((id) => {
        const check = checks.get(id);
        return check ? [check] : [];
      }),
    };
  }

  /** 업체별 지금 요율 (P6) — 운영 중·일시 정지 업체 */
  async getRates(now = new Date()): Promise<PartnerDashboardRatesResponseDto> {
    const [partners, policies] = await Promise.all([
      this.loadPartners([PartnerStatus.ACTIVE, PartnerStatus.SUSPENDED]),
      this.loadPolicies(),
    ]);

    return {
      asOf: now.toISOString(),
      items: partners.map((partner) => {
        const partnerPolicies = policies.filter(
          (p) => p.partnerId === partner.id,
        );
        return {
          partnerId: partner.id,
          partnerName: partner.name,
          partnerStatus: partner.status,
          CHARGE: currentRate(partnerPolicies, 'CHARGE', now),
          REDEEM: currentRate(partnerPolicies, 'REDEEM', now),
        };
      }),
    };
  }

  /** 업체별 순위 (P4) — 운영 중 업체는 실적이 없어도, 그 밖은 실적이 있을 때만 */
  async getRanking(
    query: PartnerDashboardRankingQueryDto,
    now = new Date(),
  ): Promise<PartnerDashboardRankingResponseDto> {
    const resolved = resolveDashboardRange(query.period, query.date, now);
    const sort = query.sort ?? PartnerRankingSort.FEE;
    const [
      partners,
      policies,
      feeRows,
      limitedRows,
      exchangeRows,
      reconciliationRows,
      wallets,
    ] = await Promise.all([
      this.loadPartners(Object.values(PartnerStatus)),
      this.loadPolicies(),
      this.queryFees(resolved.current, null),
      this.queryLimitedAccruals(resolved.current, null),
      this.queryExchanges(resolved.current, null),
      this.queryReconciliationRequired(null),
      this.dataSource.query<
        { partner_id: string; available: string; credit_limit: string }[]
      >(
        `
        SELECT w.partner_id AS partner_id,
          w.available_balance::text AS available,
          w.credit_limit::text AS credit_limit
        FROM partner_coin_wallets w
        `,
      ),
    ]);

    const figures = new Map<string, RankingAccumulator>();
    const figuresOf = (partnerId: string) => {
      const existing = figures.get(partnerId);
      if (existing) {
        return existing;
      }
      const created = emptyRankingAccumulator();
      figures.set(partnerId, created);
      return created;
    };

    for (const row of feeRows) {
      const target = figuresOf(row.partner_id);
      target.fee += BigInt(row.fee);
      target.feeGross += BigInt(row.gross);
    }
    const limitedByPartner = groupBy(limitedRows, (row) => row.partner_id);
    for (const [partnerId, rows] of limitedByPartner) {
      figuresOf(partnerId).promotionDiscount += summarizePromotionDiscount(
        rows.map(toLimitedAccrualRow),
      ).discount;
    }
    for (const row of exchangeRows) {
      if (!isExchangeTarget(row.exchange_type)) {
        continue;
      }
      const target = figuresOf(row.partner_id);
      target.completedCount[row.exchange_type] += Number(row.completed_count);
      target.completedAmount[row.exchange_type] += BigInt(row.completed_amount);
      target.failedCount += Number(row.failed_count);
    }
    for (const row of reconciliationRows) {
      const target = figuresOf(row.partner_id);
      target.reconciliationCount += Number(row.count);
      target.reconciliationAmount += BigInt(row.amount);
    }

    const total = emptyRankingAccumulator();
    for (const value of figures.values()) {
      addRankingAccumulator(total, value);
    }
    const walletOf = new Map(wallets.map((w) => [w.partner_id, w]));

    const items: PartnerRankingItemDto[] = partners
      .filter(
        (partner) =>
          partner.status === PartnerStatus.ACTIVE || figures.has(partner.id),
      )
      .map((partner) => {
        const value = figures.get(partner.id) ?? emptyRankingAccumulator();
        const partnerPolicies = policies.filter(
          (p) => p.partnerId === partner.id,
        );
        const wallet = walletOf.get(partner.id);
        return {
          partnerId: partner.id,
          partnerName: partner.name,
          partnerStatus: partner.status,
          rates: {
            CHARGE: currentRate(partnerPolicies, 'CHARGE', now),
            REDEEM: currentRate(partnerPolicies, 'REDEEM', now),
          },
          ...toRankingFigures(value),
          feeShareBps: ratioBps(value.fee, total.fee),
          creditUsageBps: wallet
            ? creditUsageBps(
                BigInt(wallet.available),
                BigInt(wallet.credit_limit),
              )
            : null,
        };
      });

    items.sort(
      (a, b) =>
        compareRanking(sort, a, b) ||
        a.partnerName.localeCompare(b.partnerName),
    );

    return {
      ...resolved.response,
      asOf: now.toISOString(),
      sort,
      items,
      total: toRankingFigures(total),
    };
  }

  /**
   * 받을 돈 (P2, 지금 기준) — 미정산 금액 큰 순.
   * AD-7 B: 정산서 전 금액 · 이번 정산금(최근 유효 정산서 잔액) · 기존 미납금 · 연체를 나눈다.
   */
  async getReceivables(
    now = new Date(),
  ): Promise<PartnerDashboardReceivablesResponseDto> {
    const rows = await this.dataSource.query<
      {
        partner_id: string;
        partner_name: string;
        accrued: string;
        count: number;
        oldest_accrued_at: Date | null;
        unbilled_amount: string;
        unbilled_count: number;
        current_due: string;
        prior_due: string;
        overdue_amount: string;
        earliest_due_at: Date | null;
        settled_total: string;
        settlement_cycle: string | null;
        requires_review: boolean | null;
      }[]
    >(
      `
      WITH fees AS (
        SELECT a.partner_id,
          COALESCE(SUM(a.total_fee_amount) FILTER (WHERE a.status = 'ACCRUED'), 0) AS accrued,
          COUNT(*) FILTER (WHERE a.status = 'ACCRUED') AS count,
          MIN(a.accrued_at) FILTER (WHERE a.status = 'ACCRUED') AS oldest_accrued_at,
          COALESCE(SUM(a.total_fee_amount) FILTER (
            WHERE a.status = 'ACCRUED' AND i.id IS NULL
          ), 0) AS unbilled_amount,
          COUNT(*) FILTER (WHERE a.status = 'ACCRUED' AND i.id IS NULL) AS unbilled_count,
          COALESCE(SUM(a.total_fee_amount) FILTER (WHERE a.status = 'SETTLED'), 0) AS settled_total
        FROM partner_fee_accruals a
        LEFT JOIN partner_settlement_statement_items i
          ON i.accrual_id = a.id AND i.released_at IS NULL
        WHERE a.status IN ('ACCRUED', 'SETTLED')
        GROUP BY a.partner_id
      ),
      ranked AS (
        SELECT s.partner_id, s.total_amount - s.paid_amount AS outstanding, s.due_at,
          ROW_NUMBER() OVER (PARTITION BY s.partner_id ORDER BY s.period_end DESC) AS recency
        FROM partner_settlement_statements s
        WHERE s.status <> 'VOID'
      ),
      dues AS (
        SELECT partner_id,
          COALESCE(SUM(outstanding) FILTER (WHERE recency = 1), 0) AS current_due,
          COALESCE(SUM(outstanding) FILTER (WHERE recency > 1), 0) AS prior_due,
          COALESCE(SUM(outstanding) FILTER (WHERE outstanding > 0 AND due_at < $1), 0) AS overdue_amount,
          MIN(due_at) FILTER (WHERE outstanding > 0) AS earliest_due_at
        FROM ranked
        GROUP BY partner_id
      )
      SELECT p.id AS partner_id, p.name AS partner_name,
        COALESCE(f.accrued, 0)::text AS accrued,
        COALESCE(f.count, 0)::int AS count,
        f.oldest_accrued_at,
        COALESCE(f.unbilled_amount, 0)::text AS unbilled_amount,
        COALESCE(f.unbilled_count, 0)::int AS unbilled_count,
        COALESCE(d.current_due, 0)::text AS current_due,
        COALESCE(d.prior_due, 0)::text AS prior_due,
        COALESCE(d.overdue_amount, 0)::text AS overdue_amount,
        d.earliest_due_at,
        COALESCE(f.settled_total, 0)::text AS settled_total,
        sp.cycle AS settlement_cycle,
        sp.requires_review
      FROM partners p
      LEFT JOIN fees f ON f.partner_id = p.id
      LEFT JOIN dues d ON d.partner_id = p.id
      LEFT JOIN partner_settlement_policies sp ON sp.partner_id = p.id AND sp.is_current
      WHERE f.partner_id IS NOT NULL OR d.partner_id IS NOT NULL
      `,
      [now],
    );

    const total = {
      accrued: 0n,
      count: 0,
      unbilledAmount: 0n,
      currentDue: 0n,
      priorDue: 0n,
      overdueAmount: 0n,
    };
    const items: PartnerReceivableItemDto[] = rows.map((row) => {
      total.accrued += BigInt(row.accrued);
      total.count += Number(row.count);
      total.unbilledAmount += BigInt(row.unbilled_amount);
      total.currentDue += BigInt(row.current_due);
      total.priorDue += BigInt(row.prior_due);
      total.overdueAmount += BigInt(row.overdue_amount);
      return {
        partnerId: row.partner_id,
        partnerName: row.partner_name,
        accrued: row.accrued,
        count: Number(row.count),
        oldestAccruedAt: row.oldest_accrued_at
          ? new Date(row.oldest_accrued_at).toISOString()
          : null,
        unbilledAmount: row.unbilled_amount,
        unbilledCount: Number(row.unbilled_count),
        currentDue: row.current_due,
        priorDue: row.prior_due,
        totalDue: (BigInt(row.current_due) + BigInt(row.prior_due)).toString(),
        overdueAmount: row.overdue_amount,
        earliestDueAt: row.earliest_due_at
          ? new Date(row.earliest_due_at).toISOString()
          : null,
        settledTotal: row.settled_total,
        settlementCycle:
          (row.settlement_cycle as PartnerSettlementCycle) ?? null,
        requiresReview: row.requires_review ?? false,
      };
    });
    items.sort(
      (a, b) =>
        compareBigintDesc(a.accrued, b.accrued) ||
        a.partnerName.localeCompare(b.partnerName),
    );

    return {
      asOf: now.toISOString(),
      total: {
        accrued: total.accrued.toString(),
        count: total.count,
        unbilledAmount: total.unbilledAmount.toString(),
        currentDue: total.currentDue.toString(),
        priorDue: total.priorDue.toString(),
        totalDue: (total.currentDue + total.priorDue).toString(),
        overdueAmount: total.overdueAmount.toString(),
      },
      items,
    };
  }

  /**
   * 지급 작업 이상 (P9 · AD-8) — 끝나지 않은 거래의 job만 본다.
   * 끝난 거래(COMPLETED·FAILED_CONFIRMED)에 남은 FAILED job은 운영이 이미 처리한 것이라 뺀다.
   */
  async getJobs(now = new Date()): Promise<PartnerDashboardJobsResponseDto> {
    const rows = await this.dataSource.query<JobAbnormalRow[]>(
      `
      WITH abnormal AS (
        SELECT e.partner_id,
          j.id AS job_id,
          j.partner_exchange_id AS exchange_id,
          CASE WHEN j.status::text IN ('PENDING', 'CLAIMED') THEN 'RETRYING'
               ELSE j.status::text END AS kind,
          j.last_error_code,
          j.attempt_count,
          j.updated_at
        FROM partner_exchange_jobs j
        JOIN partner_exchanges e ON e.id = j.partner_exchange_id
        WHERE e.status::text NOT IN ('COMPLETED', 'FAILED_CONFIRMED')
          AND (
            j.status::text IN ('FAILED', 'MANUAL_REVIEW', 'PAUSED')
            OR (
              j.status::text IN ('PENDING', 'CLAIMED')
              AND j.last_error_code = $1
              AND j.attempt_count >= $2
            )
          )
      ),
      grouped AS (
        SELECT partner_id,
          (COUNT(*) FILTER (WHERE kind = 'FAILED'))::int AS failed,
          (COUNT(*) FILTER (WHERE kind = 'MANUAL_REVIEW'))::int AS manual_review,
          (COUNT(*) FILTER (WHERE kind = 'RETRYING'))::int AS retrying,
          (COUNT(*) FILTER (WHERE kind = 'PAUSED'))::int AS paused,
          MIN(updated_at) AS oldest_since
        FROM abnormal
        GROUP BY partner_id
      )
      SELECT g.partner_id, p.name AS partner_name,
        g.failed, g.manual_review, g.retrying, g.paused, g.oldest_since,
        refs.items AS refs
      FROM grouped g
      JOIN partners p ON p.id = g.partner_id
      CROSS JOIN LATERAL (
        SELECT COALESCE(json_agg(r ORDER BY r.since ASC), '[]'::json) AS items
        FROM (
          SELECT a.exchange_id AS "exchangeId",
            a.job_id AS "jobId",
            a.kind,
            a.last_error_code AS "lastErrorCode",
            a.attempt_count AS "attemptCount",
            a.updated_at AS since
          FROM abnormal a
          WHERE a.partner_id = g.partner_id
          ORDER BY a.updated_at ASC
          LIMIT ${MAX_REF_IDS}
        ) r
      ) refs
      `,
      [
        PARTNER_EXCHANGE_JOB_WORKER_EXCEPTION,
        PARTNER_EXCHANGE_JOB_ABNORMAL_RETRY_ATTEMPTS,
      ],
    );

    const total: PartnerJobAbnormalCountsDto = {
      failed: 0,
      manualReview: 0,
      retrying: 0,
      paused: 0,
    };
    const items: PartnerJobAbnormalItemDto[] = rows.map((row) => {
      const item: PartnerJobAbnormalItemDto = {
        partnerId: row.partner_id,
        partnerName: row.partner_name,
        failed: Number(row.failed),
        manualReview: Number(row.manual_review),
        retrying: Number(row.retrying),
        paused: Number(row.paused),
        oldestSince: new Date(row.oldest_since).toISOString(),
        refs: row.refs.map((ref) => ({
          exchangeId: ref.exchangeId,
          jobId: ref.jobId,
          kind: ref.kind,
          lastErrorCode: ref.lastErrorCode,
          attemptCount: Number(ref.attemptCount),
          since: new Date(ref.since).toISOString(),
        })),
      };
      total.failed += item.failed;
      total.manualReview += item.manualReview;
      total.retrying += item.retrying;
      total.paused += item.paused;
      return item;
    });
    items.sort(
      (a, b) =>
        needsAction(b) - needsAction(a) ||
        b.paused - a.paused ||
        a.partnerName.localeCompare(b.partnerName),
    );

    return { asOf: now.toISOString(), total, items };
  }

  /** 추이 (P3) — 수수료·할인은 accrued_at, 원금·건수는 completed_at 기준. 빈 버킷은 0 */
  async getSeries(
    query: PartnerDashboardSeriesQueryDto,
    now = new Date(),
  ): Promise<PartnerDashboardSeriesResponseDto> {
    const { window, keys } = resolveDashboardBuckets(
      query.bucket,
      query.from,
      query.to,
      now,
    );
    const partnerId = query.partnerId ?? null;
    const unit = query.bucket.toLowerCase();
    const [feeRows, exchangeRows, limitedRows] = await Promise.all([
      this.dataSource.query<
        { bucket: string; exchange_type: string; fee: string }[]
      >(
        `
        SELECT ${kstBucketKeySql('a.accrued_at', '$3')} AS bucket,
          a.exchange_type::text AS exchange_type,
          COALESCE(SUM(a.total_fee_amount), 0)::text AS fee
        FROM partner_fee_accruals a
        WHERE a.accrued_at >= $1 AND a.accrued_at < $2
          AND a.status::text <> 'VOID'
          AND ($4::uuid IS NULL OR a.partner_id = $4::uuid)
        GROUP BY 1, 2
        `,
        [window.start, window.end, unit, partnerId],
      ),
      this.dataSource.query<
        {
          bucket: string;
          exchange_type: string;
          count: number;
          amount: string;
        }[]
      >(
        `
        SELECT ${kstBucketKeySql('e.completed_at', '$3')} AS bucket,
          e.exchange_type::text AS exchange_type,
          COUNT(*)::int AS count,
          COALESCE(SUM(e.amount), 0)::text AS amount
        FROM partner_exchanges e
        WHERE e.status::text = 'COMPLETED'
          AND e.completed_at >= $1 AND e.completed_at < $2
          AND ($4::uuid IS NULL OR e.partner_id = $4::uuid)
        GROUP BY 1, 2
        `,
        [window.start, window.end, unit, partnerId],
      ),
      this.queryLimitedAccruals(window, partnerId),
    ]);

    const buckets = new Map(
      keys.map((key) => [
        key,
        {
          fee: { CHARGE: 0n, REDEEM: 0n },
          gross: { CHARGE: 0n, REDEEM: 0n },
          count: { CHARGE: 0, REDEEM: 0 },
          discount: 0n,
        },
      ]),
    );
    for (const row of feeRows) {
      const bucket = buckets.get(row.bucket);
      if (bucket && isExchangeTarget(row.exchange_type)) {
        bucket.fee[row.exchange_type] += BigInt(row.fee);
      }
    }
    for (const row of exchangeRows) {
      const bucket = buckets.get(row.bucket);
      if (bucket && isExchangeTarget(row.exchange_type)) {
        bucket.gross[row.exchange_type] += BigInt(row.amount);
        bucket.count[row.exchange_type] += Number(row.count);
      }
    }
    const limitedByBucket = groupBy(limitedRows, (row) =>
      dashboardBucketKey(query.bucket, new Date(row.accrued_at)),
    );
    for (const [key, rows] of limitedByBucket) {
      const bucket = buckets.get(key);
      if (bucket) {
        bucket.discount += summarizePromotionDiscount(
          rows.map(toLimitedAccrualRow),
        ).discount;
      }
    }

    return {
      bucket: query.bucket,
      from: query.from,
      to: query.to,
      timezone: KST_TIME_ZONE,
      asOf: now.toISOString(),
      partnerId,
      items: [...buckets].map(([key, bucket]) => ({
        key,
        feeCharge: bucket.fee.CHARGE.toString(),
        feeRedeem: bucket.fee.REDEEM.toString(),
        promotionDiscount: bucket.discount.toString(),
        grossCharge: bucket.gross.CHARGE.toString(),
        grossRedeem: bucket.gross.REDEEM.toString(),
        countCharge: bucket.count.CHARGE,
        countRedeem: bucket.count.REDEEM,
      })),
    };
  }

  /** 기간 한정 정책 (P7) — 조회 기간과 겹치는 활성 기간 한정 정책, 끝나는 순 */
  async getLimitedPolicies(
    query: DashboardPeriodQueryDto,
    now = new Date(),
  ): Promise<PartnerDashboardLimitedPoliciesResponseDto> {
    const resolved = resolveDashboardRange(query.period, query.date, now);
    const window = resolved.current;
    const [partners, policies, limitedRows] = await Promise.all([
      this.loadPartners(Object.values(PartnerStatus)),
      this.loadPolicies(),
      this.queryLimitedAccruals(window, null),
    ]);

    const limited = policies
      .filter(
        (p) =>
          isLimitedPolicy(p) &&
          p.effectiveFrom < window.end &&
          p.effectiveTo !== null &&
          p.effectiveTo > window.start,
      )
      .sort(
        (a, b) =>
          (a.effectiveTo?.getTime() ?? 0) - (b.effectiveTo?.getTime() ?? 0),
      );
    if (limited.length === 0) {
      return {
        ...resolved.response,
        asOf: now.toISOString(),
        items: [],
      };
    }

    const effectWindows = limited.map((policy) => {
      const end = policy.effectiveTo ?? now;
      const duringEnd = new Date(
        Math.max(
          policy.effectiveFrom.getTime(),
          Math.min(end.getTime(), now.getTime()),
        ),
      );
      const length = duringEnd.getTime() - policy.effectiveFrom.getTime();
      return {
        policy,
        beforeStart: new Date(policy.effectiveFrom.getTime() - length),
        duringEnd,
      };
    });

    const [reasonRows, effectRows] = await Promise.all([
      this.dataSource.query<{ target_id: string; reason: string | null }[]>(
        `
        SELECT DISTINCT ON (l.target_id) l.target_id::text AS target_id, l.reason
        FROM audit_logs l
        WHERE l.action_type = 'CREATE_PARTNER_FEE_POLICY'
          AND l.target_id = ANY($1::text[])
        ORDER BY l.target_id, l.created_at DESC
        `,
        [limited.map((p) => p.id)],
      ),
      this.dataSource.query<
        {
          policy_id: string;
          during_count: number;
          during_amount: string;
          before_count: number;
          before_amount: string;
        }[]
      >(
        `
        SELECT w.policy_id::text AS policy_id,
          (COUNT(e.id) FILTER (WHERE e.completed_at >= w.during_start))::int AS during_count,
          COALESCE(SUM(e.amount) FILTER (WHERE e.completed_at >= w.during_start), 0)::text AS during_amount,
          (COUNT(e.id) FILTER (WHERE e.completed_at < w.during_start))::int AS before_count,
          COALESCE(SUM(e.amount) FILTER (WHERE e.completed_at < w.during_start), 0)::text AS before_amount
        FROM unnest($1::uuid[], $2::uuid[], $3::text[], $4::timestamptz[], $5::timestamptz[], $6::timestamptz[])
          AS w(policy_id, partner_id, target, before_start, during_start, during_end)
        LEFT JOIN partner_exchanges e ON e.partner_id = w.partner_id
          AND e.status::text = 'COMPLETED'
          AND (w.target = 'ALL' OR e.exchange_type::text = w.target)
          AND e.completed_at >= w.before_start AND e.completed_at < w.during_end
        GROUP BY w.policy_id
        `,
        [
          effectWindows.map((w) => w.policy.id),
          effectWindows.map((w) => w.policy.partnerId),
          effectWindows.map((w) => w.policy.feeTarget),
          effectWindows.map((w) => w.beforeStart),
          effectWindows.map((w) => w.policy.effectiveFrom),
          effectWindows.map((w) => w.duringEnd),
        ],
      ),
    ]);

    const nameOf = new Map(partners.map((p) => [p.id, p.name]));
    const reasonOf = new Map(reasonRows.map((r) => [r.target_id, r.reason]));
    const effectOf = new Map(effectRows.map((r) => [r.policy_id, r]));
    const accrualsOf = groupBy(limitedRows, (row) => row.fee_policy_id);

    const items: LimitedPolicyItemDto[] = limited.map((policy) => {
      const effectiveTo = policy.effectiveTo ?? now;
      const partnerPolicies = policies.filter(
        (p) => p.partnerId === policy.partnerId,
      );
      const contractRates: LimitedPolicyContractRatesDto = {};
      for (const target of targetsOf(policy)) {
        contractRates[target] =
          contractPolicyAt(partnerPolicies, target, policy.effectiveFrom)
            ?.feeRateBps ?? null;
      }
      const accruals = accrualsOf.get(policy.id) ?? [];
      const discount = summarizePromotionDiscount(
        accruals.map(toLimitedAccrualRow),
      );
      const effect = effectOf.get(policy.id);
      return {
        policyId: policy.id,
        partnerId: policy.partnerId,
        partnerName: nameOf.get(policy.partnerId) ?? '',
        target: policy.feeTarget,
        rateBps: policy.feeRateBps,
        contractRates,
        effectiveFrom: policy.effectiveFrom.toISOString(),
        effectiveTo: effectiveTo.toISOString(),
        remainingDays:
          effectiveTo <= now
            ? 0
            : Math.ceil((effectiveTo.getTime() - now.getTime()) / DAY_MS),
        reason: reasonOf.get(policy.id) ?? null,
        fee: accruals
          .reduce((sum, row) => sum + BigInt(row.total_fee_amount), 0n)
          .toString(),
        cost: discount.discount.toString(),
        unknownCount: discount.unknownCount,
        effect: {
          during: {
            count: Number(effect?.during_count ?? 0),
            amount: effect?.during_amount ?? '0',
          },
          before: {
            count: Number(effect?.before_count ?? 0),
            amount: effect?.before_amount ?? '0',
          },
        },
      };
    });

    return {
      ...resolved.response,
      asOf: now.toISOString(),
      items,
    };
  }

  private loadPartners(
    statuses: PartnerStatus[],
  ): Promise<{ id: string; name: string; status: PartnerStatus }[]> {
    return this.dataSource.query(
      `
      SELECT p.id, p.name, p.status::text AS status
      FROM partners p
      WHERE p.status::text = ANY($1::text[])
      ORDER BY p.name
      `,
      [statuses],
    );
  }

  /** 정책 테이블은 업체 수 × 수 건이라 전부 읽어 메모리에서 타임라인을 계산한다 */
  private async loadPolicies(): Promise<PolicyRow[]> {
    const rows = await this.dataSource.query<
      {
        id: string;
        partner_id: string;
        fee_target: string;
        fee_rate_bps: number;
        fixed_fee_amount: string;
        effective_from: Date;
        effective_to: Date | null;
        is_active: boolean;
        created_at: Date;
      }[]
    >(
      `
      SELECT id, partner_id, fee_target::text AS fee_target, fee_rate_bps,
        fixed_fee_amount::text AS fixed_fee_amount, effective_from, effective_to,
        is_active, created_at
      FROM partner_fee_policies
      `,
    );
    return rows.map((row) => ({
      id: row.id,
      partnerId: row.partner_id,
      feeTarget: row.fee_target,
      feeRateBps: Number(row.fee_rate_bps),
      fixedFeeAmount: row.fixed_fee_amount,
      effectiveFrom: new Date(row.effective_from),
      effectiveTo: row.effective_to ? new Date(row.effective_to) : null,
      isActive: row.is_active,
      createdAt: new Date(row.created_at),
    }));
  }
}

/** 지금 적용 요율 + 계약·끝난 뒤 요율 (P6 한 칸, P4 `rates`) */
/** 운영이 손대야 하는 작업 수 (긴급 중단 보류는 의도된 정지라 뺀다) */
function needsAction(counts: PartnerJobAbnormalCountsDto): number {
  return counts.failed + counts.manualReview + counts.retrying;
}

function currentRate(
  partnerPolicies: PolicySnapshot[],
  target: ExchangeTarget,
  now: Date,
): PartnerRateDto | null {
  const current = applicablePolicyAt(partnerPolicies, target, now);
  if (!current) {
    return null;
  }
  const contract = contractPolicyAt(partnerPolicies, target, now);
  const after = current.effectiveTo
    ? applicablePolicyAt(partnerPolicies, target, current.effectiveTo)
    : null;
  return {
    policyId: current.id,
    rateBps: current.feeRateBps,
    fixedFee: current.fixedFeeAmount,
    limited: current.effectiveTo !== null,
    effectiveTo: current.effectiveTo?.toISOString() ?? null,
    contractRateBps: contract?.feeRateBps ?? null,
    afterRateBps: after?.feeRateBps ?? null,
  };
}

function toLimitedAccrualRow(row: LimitedRow): LimitedAccrualRow {
  return {
    grossAmount: row.gross_amount,
    totalFeeAmount: row.total_fee_amount,
    contractFeeRateBps:
      row.contract_fee_rate_bps === null
        ? null
        : Number(row.contract_fee_rate_bps),
    contractFixedFeeAmount: row.contract_fixed_fee_amount,
    contractRoundingRule: row.contract_rounding_rule as FeeRoundingRule | null,
  };
}
