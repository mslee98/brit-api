import { PartnerSettlementCycle } from '../domain/enums/partner-settlement-cycle.enum';
import {
  latestClosedPeriod,
  settlementDueAt,
  type SettlementPeriodPolicy,
} from './settlement-period.util';

const base: SettlementPeriodPolicy = {
  cycle: PartnerSettlementCycle.DAILY,
  weekday: null,
  monthDay: null,
  intervalDays: null,
  anchorDate: null,
  cutoffHour: 0,
};

/** KST 시각 문자열 → Date */
function kst(value: string): Date {
  return new Date(`${value}+09:00`);
}

function iso(period: { start: Date; end: Date } | null) {
  return period
    ? { start: period.start.toISOString(), end: period.end.toISOString() }
    : null;
}

describe('latestClosedPeriod', () => {
  it('DAILY: 어제 0시 ~ 오늘 0시 (KST)', () => {
    expect(iso(latestClosedPeriod(base, kst('2026-12-11T10:00:00')))).toEqual({
      start: kst('2026-12-10T00:00:00').toISOString(),
      end: kst('2026-12-11T00:00:00').toISOString(),
    });
  });

  it('DAILY 기준 시간 6시: 6시 전이면 그 전날 구간', () => {
    const policy = { ...base, cutoffHour: 6 };
    expect(iso(latestClosedPeriod(policy, kst('2026-12-11T05:59:59')))).toEqual(
      {
        start: kst('2026-12-09T06:00:00').toISOString(),
        end: kst('2026-12-10T06:00:00').toISOString(),
      },
    );
    expect(iso(latestClosedPeriod(policy, kst('2026-12-11T06:00:00')))).toEqual(
      {
        start: kst('2026-12-10T06:00:00').toISOString(),
        end: kst('2026-12-11T06:00:00').toISOString(),
      },
    );
  });

  it('WEEKLY 월요일: 지난 월요일 0시까지 7일', () => {
    const policy = {
      ...base,
      cycle: PartnerSettlementCycle.WEEKLY,
      weekday: 1,
    };
    // 2026-12-11은 금요일
    expect(iso(latestClosedPeriod(policy, kst('2026-12-11T10:00:00')))).toEqual(
      {
        start: kst('2026-11-30T00:00:00').toISOString(),
        end: kst('2026-12-07T00:00:00').toISOString(),
      },
    );
    // 월요일 당일 마감 직후
    expect(iso(latestClosedPeriod(policy, kst('2026-12-14T00:00:00')))).toEqual(
      {
        start: kst('2026-12-07T00:00:00').toISOString(),
        end: kst('2026-12-14T00:00:00').toISOString(),
      },
    );
  });

  it('MONTHLY 1일: 지난달 1일 ~ 이번 달 1일, 연말을 넘는다', () => {
    const policy = {
      ...base,
      cycle: PartnerSettlementCycle.MONTHLY,
      monthDay: 1,
    };
    expect(iso(latestClosedPeriod(policy, kst('2027-01-01T00:00:01')))).toEqual(
      {
        start: kst('2026-12-01T00:00:00').toISOString(),
        end: kst('2027-01-01T00:00:00').toISOString(),
      },
    );
  });

  it('MONTHLY 15일: 15일 전이면 전전달 15일 ~ 지난달 15일', () => {
    const policy = {
      ...base,
      cycle: PartnerSettlementCycle.MONTHLY,
      monthDay: 15,
    };
    expect(iso(latestClosedPeriod(policy, kst('2027-01-10T12:00:00')))).toEqual(
      {
        start: kst('2026-11-15T00:00:00').toISOString(),
        end: kst('2026-12-15T00:00:00').toISOString(),
      },
    );
  });

  it('EVERY_N_DAYS: 기준일부터 N일 단위, 첫 구간 전이면 null', () => {
    const policy = {
      ...base,
      cycle: PartnerSettlementCycle.EVERY_N_DAYS,
      intervalDays: 3,
      anchorDate: '2026-12-01',
    };
    expect(latestClosedPeriod(policy, kst('2026-12-03T23:59:59'))).toBeNull();
    expect(iso(latestClosedPeriod(policy, kst('2026-12-11T10:00:00')))).toEqual(
      {
        start: kst('2026-12-07T00:00:00').toISOString(),
        end: kst('2026-12-10T00:00:00').toISOString(),
      },
    );
  });

  it('MANUAL은 자동 마감이 없다', () => {
    expect(
      latestClosedPeriod(
        { ...base, cycle: PartnerSettlementCycle.MANUAL },
        kst('2026-12-11T10:00:00'),
      ),
    ).toBeNull();
  });
});

describe('settlementDueAt', () => {
  it('기간 끝 + 입금 기한 일수', () => {
    expect(settlementDueAt(kst('2026-12-11T00:00:00'), 3).toISOString()).toBe(
      kst('2026-12-14T00:00:00').toISOString(),
    );
  });
});
