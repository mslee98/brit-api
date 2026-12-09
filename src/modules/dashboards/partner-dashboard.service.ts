import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

import { FeeRoundingRule } from '../partners/domain/enums/fee-rounding-rule.enum';
import { PartnerStatus } from '../partners/domain/enums/partner-status.enum';
import { DashboardCheckLevel } from './domain/enums/dashboard-check-level.enum';
import { PartnerIntegrityCheckId } from './domain/enums/partner-integrity-check-id.enum';
import { PartnerDashboardSummaryQueryDto } from './dto/dashboard-query.dto';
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
  resolveDashboardRange,
  type DashboardWindow,
} from './utils/dashboard-range.util';
import {
  applicablePolicyAt,
  contractPolicyAt,
  evaluatePartnerPolicies,
  type ExchangeTarget,
  type PolicySnapshot,
} from './utils/fee-policy-timeline.util';
import {
  summarizePromotionDiscount,
  type LimitedAccrualRow,
} from './utils/promotion-discount.util';

const EXCHANGE_TYPES = ['CHARGE', 'REDEEM'] as const;

const LEVEL_RANK: Record<DashboardCheckLevel, number> = {
  CRITICAL: 0,
  WARNING: 1,
  INFO: 2,
};

/** 수수료 누락·계산 불일치를 보는 최근 기간 */
const INTEGRITY_LOOKBACK_MS = 90 * 24 * 60 * 60 * 1000;
/** 감시 항목마다 돌려주는 관련 id 최대 개수 */
const MAX_REF_IDS = 20;

const INTEGRITY_LEVELS: Record<PartnerIntegrityCheckId, DashboardCheckLevel> = {
  FEE_MISSING: DashboardCheckLevel.CRITICAL,
  NO_POLICY_NOW: DashboardCheckLevel.CRITICAL,
  NO_POLICY_SOON: DashboardCheckLevel.CRITICAL,
  CALC_MISMATCH: DashboardCheckLevel.CRITICAL,
  ZERO_RATE_CONTRACT: DashboardCheckLevel.CRITICAL,
  SHADOWED_POLICY: DashboardCheckLevel.WARNING,
  LIMITED_ABOVE_CONTRACT: DashboardCheckLevel.WARNING,
  LIMITED_ENDING_SOON: DashboardCheckLevel.INFO,
};
/** 응답 순서: 위험 → 주의 → 알림 */
const INTEGRITY_ORDER = Object.values(PartnerIntegrityCheckId).sort(
  (a, b) => LEVEL_RANK[INTEGRITY_LEVELS[a]] - LEVEL_RANK[INTEGRITY_LEVELS[b]],
);

type IntegrityRow = { partner_id: string; count: number; ref_ids: string[] };
type ExchangeType = (typeof EXCHANGE_TYPES)[number];

/** 한 구간의 기간 값 (이번·직전 두 번 계산해 {value, previous}로 묶는다) */
type SummaryWindowValues = {
  accrued: bigint;
  accruedCount: number;
  grossAmount: bigint;
  feeByType: Record<ExchangeType, bigint>;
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
  completedCount: Record<ExchangeType, number>;
  completedAmount: Record<ExchangeType, bigint>;
  failedCount: Record<ExchangeType, number>;
  durationMedianSeconds: number | null;
  activeUsers: number;
  newLinks: number;
};

type FeeRow = {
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

type LimitedRow = {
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

    const exchangeType = (type: ExchangeType) => ({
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
      if (isExchangeType(row.exchange_type)) {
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
      if (!isExchangeType(row.exchange_type)) {
        continue;
      }
      values.completedCount[row.exchange_type] = Number(row.completed_count);
      values.completedAmount[row.exchange_type] = BigInt(row.completed_amount);
      values.failedCount[row.exchange_type] = Number(row.failed_count);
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
      SELECT a.exchange_type::text AS exchange_type,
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
      GROUP BY a.exchange_type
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
      SELECT a.gross_amount::text AS gross_amount,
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
  ): Promise<
    {
      exchange_type: string;
      completed_count: number;
      completed_amount: string;
      failed_count: number;
    }[]
  > {
    return this.dataSource.query(
      `
      SELECT e.exchange_type::text AS exchange_type,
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
      GROUP BY e.exchange_type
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
  ): Promise<Record<ExchangeType, { count: number; amount: string }>> {
    const rows = await this.dataSource.query<
      { exchange_type: string; count: number; amount: string }[]
    >(
      `
      SELECT e.exchange_type::text AS exchange_type,
        COUNT(*)::int AS count,
        COALESCE(SUM(e.amount), 0)::text AS amount
      FROM partner_exchanges e
      WHERE e.status::text = 'RECONCILIATION_REQUIRED'
        AND ($1::uuid IS NULL OR e.partner_id = $1::uuid)
      GROUP BY e.exchange_type
      `,
      [partnerId],
    );
    const result = {
      CHARGE: { count: 0, amount: '0' },
      REDEEM: { count: 0, amount: '0' },
    };
    for (const row of rows) {
      if (isExchangeType(row.exchange_type)) {
        result[row.exchange_type] = {
          count: Number(row.count),
          amount: row.amount,
        };
      }
    }
    return result;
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
    const [partners, policies, missingRows, mismatchRows] = await Promise.all([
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

    const rateFor = (
      partnerPolicies: PolicySnapshot[],
      target: ExchangeTarget,
    ): PartnerRateDto | null => {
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
    };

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
          CHARGE: rateFor(partnerPolicies, 'CHARGE'),
          REDEEM: rateFor(partnerPolicies, 'REDEEM'),
        };
      }),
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
  private async loadPolicies(): Promise<PolicySnapshot[]> {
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

function isExchangeType(value: string): value is ExchangeType {
  return (EXCHANGE_TYPES as readonly string[]).includes(value);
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
