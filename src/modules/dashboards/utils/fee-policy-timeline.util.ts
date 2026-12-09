/**
 * 수수료 정책 타임라인 계산 (p0-admin-dashboard.md §4.6·§4.7).
 * 서버 실행 규칙(`PartnerFeePoliciesService.findApplicableActivePolicy`)과 같은 순서로 고른다:
 * 활성 · `effective_from <= t` · (`effective_to` 없음 또는 `> t`) → 대상 일치 → '전체',
 * 그 안에서 시작이 늦은 것, 같으면 늦게 만든 것.
 */
export type ExchangeTarget = 'CHARGE' | 'REDEEM';
export const EXCHANGE_TARGETS: readonly ExchangeTarget[] = ['CHARGE', 'REDEEM'];

export function isExchangeTarget(value: string): value is ExchangeTarget {
  return (EXCHANGE_TARGETS as readonly string[]).includes(value);
}

export type PolicySnapshot = {
  id: string;
  partnerId: string;
  feeTarget: string;
  feeRateBps: number;
  fixedFeeAmount: string;
  effectiveFrom: Date;
  effectiveTo: Date | null;
  isActive: boolean;
  createdAt: Date;
};

function newestFirst(a: PolicySnapshot, b: PolicySnapshot): number {
  return (
    b.effectiveFrom.getTime() - a.effectiveFrom.getTime() ||
    b.createdAt.getTime() - a.createdAt.getTime()
  );
}

function pickByTarget<T extends PolicySnapshot>(
  candidates: T[],
  target: ExchangeTarget,
): T | null {
  const sorted = [...candidates].sort(newestFirst);
  return (
    sorted.find((p) => p.feeTarget === target) ??
    sorted.find((p) => p.feeTarget === 'ALL') ??
    null
  );
}

export function isLimitedPolicy(policy: PolicySnapshot): boolean {
  return policy.isActive && policy.effectiveTo !== null;
}

export function isContractPolicy(policy: PolicySnapshot): boolean {
  return policy.isActive && policy.effectiveTo === null;
}

export function targetsOf(policy: PolicySnapshot): ExchangeTarget[] {
  return policy.feeTarget === 'ALL'
    ? [...EXCHANGE_TARGETS]
    : EXCHANGE_TARGETS.filter((t) => t === policy.feeTarget);
}

/** 시각 `at`에 `target` 전환에 적용되는 정책 (서버 실행 규칙과 같음) */
export function applicablePolicyAt<T extends PolicySnapshot>(
  policies: T[],
  target: ExchangeTarget,
  at: Date,
): T | null {
  return pickByTarget(
    policies.filter(
      (p) =>
        p.isActive &&
        p.effectiveFrom <= at &&
        (p.effectiveTo === null || p.effectiveTo > at),
    ),
    target,
  );
}

/** 시각 `at`의 계약 정책 (활성 · 종료일 없음) — 프로모션 할인 비교 기준 (D-13) */
export function contractPolicyAt(
  policies: PolicySnapshot[],
  target: ExchangeTarget,
  at: Date,
): PolicySnapshot | null {
  return pickByTarget(
    policies.filter((p) => isContractPolicy(p) && p.effectiveFrom <= at),
    target,
  );
}

function overlaps(a: PolicySnapshot, b: PolicySnapshot): boolean {
  const aEnd = a.effectiveTo?.getTime() ?? Number.POSITIVE_INFINITY;
  const bEnd = b.effectiveTo?.getTime() ?? Number.POSITIVE_INFINITY;
  return a.effectiveFrom.getTime() < bEnd && b.effectiveFrom.getTime() < aEnd;
}

export type PolicyCheckId =
  | 'NO_POLICY_NOW'
  | 'NO_POLICY_SOON'
  | 'SHADOWED_POLICY'
  | 'ZERO_RATE_CONTRACT'
  | 'LIMITED_ABOVE_CONTRACT'
  | 'LIMITED_ENDING_SOON';

export type PolicyCheckFinding = {
  id: PolicyCheckId;
  partnerId: string;
  target: ExchangeTarget | null;
  refIds: string[];
};

const SOON_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * 한 업체의 정책 감시 (P5). `checkFallback`이 false면(업체가 ACTIVE 아님) 적용 정책 없음 계열은 보지 않는다.
 */
export function evaluatePartnerPolicies(
  partnerId: string,
  policies: PolicySnapshot[],
  now: Date,
  checkFallback: boolean,
): PolicyCheckFinding[] {
  const findings: PolicyCheckFinding[] = [];
  const soon = new Date(now.getTime() + SOON_MS);
  const notEnded = (p: PolicySnapshot) =>
    p.isActive && (p.effectiveTo === null || p.effectiveTo > now);

  if (checkFallback) {
    for (const target of EXCHANGE_TARGETS) {
      if (!applicablePolicyAt(policies, target, now)) {
        findings.push({ id: 'NO_POLICY_NOW', partnerId, target, refIds: [] });
      }
    }
    const reportedSoon = new Set<ExchangeTarget>();
    for (const policy of policies) {
      const end = policy.effectiveTo;
      if (!policy.isActive || end === null || end <= now || end > soon) {
        continue;
      }
      for (const target of targetsOf(policy)) {
        if (
          !reportedSoon.has(target) &&
          applicablePolicyAt(policies, target, now) !== null &&
          !applicablePolicyAt(policies, target, end)
        ) {
          reportedSoon.add(target);
          findings.push({
            id: 'NO_POLICY_SOON',
            partnerId,
            target,
            refIds: [policy.id],
          });
        }
      }
    }
  }

  for (const policy of policies.filter(notEnded)) {
    if (
      isContractPolicy(policy) &&
      policy.feeRateBps === 0 &&
      BigInt(policy.fixedFeeAmount) === 0n
    ) {
      findings.push({
        id: 'ZERO_RATE_CONTRACT',
        partnerId,
        target: null,
        refIds: [policy.id],
      });
    }

    const end = policy.effectiveTo;
    if (end === null) {
      continue;
    }

    // '전체' 기간 한정 정책인데 같은 기간 대상 일치 정책이 있으면 그 대상에는 적용되지 않는다
    if (policy.feeTarget === 'ALL') {
      const shadowing = policies.filter(
        (p) => p.isActive && p.feeTarget !== 'ALL' && overlaps(p, policy),
      );
      if (shadowing.length > 0) {
        findings.push({
          id: 'SHADOWED_POLICY',
          partnerId,
          target: null,
          refIds: [policy.id, ...shadowing.map((p) => p.id)],
        });
      }
    }

    for (const target of targetsOf(policy)) {
      const contract = contractPolicyAt(policies, target, policy.effectiveFrom);
      if (contract && policy.feeRateBps > contract.feeRateBps) {
        findings.push({
          id: 'LIMITED_ABOVE_CONTRACT',
          partnerId,
          target,
          refIds: [policy.id, contract.id],
        });
      }
    }

    if (end <= soon) {
      findings.push({
        id: 'LIMITED_ENDING_SOON',
        partnerId,
        target: null,
        refIds: [policy.id],
      });
    }
  }

  return findings;
}
