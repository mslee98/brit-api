import {
  applicablePolicyAt,
  contractPolicyAt,
  evaluatePartnerPolicies,
  type PolicySnapshot,
} from './fee-policy-timeline.util';

const NOW = new Date('2026-12-09T05:00:00.000Z');
const days = (n: number) => new Date(NOW.getTime() + n * 86_400_000);

let seq = 0;
function policy(overrides: Partial<PolicySnapshot>): PolicySnapshot {
  seq += 1;
  return {
    id: `p-${seq}`,
    partnerId: 'partner-1',
    feeTarget: 'ALL',
    feeRateBps: 70,
    fixedFeeAmount: '0',
    effectiveFrom: days(-60),
    effectiveTo: null,
    isActive: true,
    createdAt: days(-60),
    ...overrides,
  };
}

const ids = (findings: { id: string }[]) => findings.map((f) => f.id).sort();

describe('applicablePolicyAt / contractPolicyAt', () => {
  it('대상 일치가 시작이 늦은 "전체"보다 먼저다 · 기간 한정이 계약을 이긴다', () => {
    const charge = policy({ feeTarget: 'CHARGE', feeRateBps: 60 });
    const all = policy({ feeTarget: 'ALL', effectiveFrom: days(-1) });
    const promo = policy({
      feeTarget: 'CHARGE',
      feeRateBps: 30,
      effectiveFrom: days(-7),
      effectiveTo: days(23),
    });
    const policies = [charge, all, promo];

    expect(applicablePolicyAt(policies, 'CHARGE', NOW)?.id).toBe(promo.id);
    expect(applicablePolicyAt(policies, 'REDEEM', NOW)?.id).toBe(all.id);
    expect(applicablePolicyAt(policies, 'CHARGE', days(23))?.id).toBe(
      charge.id,
    );
    expect(contractPolicyAt(policies, 'CHARGE', NOW)?.id).toBe(charge.id);
  });

  it('시작이 같으면 늦게 만든 정책', () => {
    const older = policy({ createdAt: days(-60) });
    const newer = policy({ createdAt: days(-59) });
    expect(applicablePolicyAt([older, newer], 'REDEEM', NOW)?.id).toBe(
      newer.id,
    );
  });
});

describe('evaluatePartnerPolicies', () => {
  it('계약 + 기간 한정이 정상이면 곧 끝남 알림 외에는 없다', () => {
    const findings = evaluatePartnerPolicies(
      'partner-1',
      [
        policy({ feeTarget: 'CHARGE', feeRateBps: 60 }),
        policy({ feeTarget: 'ALL' }),
        policy({
          feeTarget: 'CHARGE',
          feeRateBps: 30,
          effectiveFrom: days(-7),
          effectiveTo: days(3),
        }),
      ],
      NOW,
      true,
    );
    expect(ids(findings)).toEqual(['LIMITED_ENDING_SOON']);
  });

  it('지금 정책 없음 · 7일 안에 정책 없음', () => {
    const findings = evaluatePartnerPolicies(
      'partner-1',
      [
        policy({
          feeTarget: 'CHARGE',
          feeRateBps: 30,
          effectiveFrom: days(-7),
          effectiveTo: days(3),
        }),
      ],
      NOW,
      true,
    );
    expect(findings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'NO_POLICY_NOW', target: 'REDEEM' }),
        expect.objectContaining({ id: 'NO_POLICY_SOON', target: 'CHARGE' }),
      ]),
    );
  });

  it('ACTIVE가 아닌 업체는 적용 정책 없음 계열을 보지 않는다', () => {
    const findings = evaluatePartnerPolicies('partner-1', [], NOW, false);
    expect(findings).toEqual([]);
  });

  it('종료일 없는 0% 정책 · 계약보다 비싼 기간 한정 · 가려진 "전체" 기간 한정', () => {
    const findings = evaluatePartnerPolicies(
      'partner-1',
      [
        policy({ feeTarget: 'CHARGE', feeRateBps: 0 }),
        policy({ feeTarget: 'REDEEM', feeRateBps: 50 }),
        policy({
          feeTarget: 'ALL',
          feeRateBps: 60,
          effectiveFrom: days(-1),
          effectiveTo: days(30),
        }),
      ],
      NOW,
      true,
    );
    expect(ids(findings)).toEqual([
      'LIMITED_ABOVE_CONTRACT',
      'LIMITED_ABOVE_CONTRACT',
      'SHADOWED_POLICY',
      'ZERO_RATE_CONTRACT',
    ]);
  });

  it('0% 기간 한정 정책은 정상 (D-16)', () => {
    const findings = evaluatePartnerPolicies(
      'partner-1',
      [
        policy({ feeTarget: 'ALL' }),
        policy({
          feeTarget: 'ALL',
          feeRateBps: 0,
          effectiveFrom: days(-1),
          effectiveTo: days(30),
        }),
      ],
      NOW,
      true,
    );
    expect(findings).toEqual([]);
  });
});
