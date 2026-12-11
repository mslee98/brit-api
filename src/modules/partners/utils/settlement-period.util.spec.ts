import { PartnerSettlementCycle } from '../domain/enums/partner-settlement-cycle.enum';
import {
  closedPeriodsAfter,
  latestClosedPeriod,
  previousPeriod,
  settlementDueDates,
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

describe('previousPeriod', () => {
  it('DAILY: 하루 전 구간', () => {
    const period = latestClosedPeriod(base, kst('2026-12-11T10:00:00'));
    expect(iso(previousPeriod(base, period!))).toEqual({
      start: kst('2026-12-09T00:00:00').toISOString(),
      end: kst('2026-12-10T00:00:00').toISOString(),
    });
  });

  it('MONTHLY: 한 달 전 구간', () => {
    const policy = {
      ...base,
      cycle: PartnerSettlementCycle.MONTHLY,
      monthDay: 1,
    };
    const period = latestClosedPeriod(policy, kst('2027-01-10T12:00:00'));
    expect(iso(previousPeriod(policy, period!))).toEqual({
      start: kst('2026-11-01T00:00:00').toISOString(),
      end: kst('2026-12-01T00:00:00').toISOString(),
    });
  });
});

describe('closedPeriodsAfter', () => {
  it('DAILY 3일 누락: 3개 구간을 오래된 순으로', () => {
    const periods = closedPeriodsAfter(
      base,
      kst('2026-12-08T00:00:00'),
      kst('2026-12-11T10:00:00'),
      31,
    );
    expect(periods.map(iso)).toEqual([
      {
        start: kst('2026-12-08T00:00:00').toISOString(),
        end: kst('2026-12-09T00:00:00').toISOString(),
      },
      {
        start: kst('2026-12-09T00:00:00').toISOString(),
        end: kst('2026-12-10T00:00:00').toISOString(),
      },
      {
        start: kst('2026-12-10T00:00:00').toISOString(),
        end: kst('2026-12-11T00:00:00').toISOString(),
      },
    ]);
  });

  it('floor가 최신 마감 기간 끝 이후면 빈 배열', () => {
    expect(
      closedPeriodsAfter(
        base,
        kst('2026-12-11T00:00:00'),
        kst('2026-12-11T10:00:00'),
        31,
      ),
    ).toEqual([]);
  });

  it('WEEKLY: 첫 구간 시작이 floor보다 앞서면 floor로 자른다', () => {
    const policy = {
      ...base,
      cycle: PartnerSettlementCycle.WEEKLY,
      weekday: 1,
    };
    // 2026-12-14(월) 기준 시각, floor는 그 전 주 목요일
    const periods = closedPeriodsAfter(
      policy,
      kst('2026-12-10T00:00:00'),
      kst('2026-12-15T09:00:00'),
      31,
    );
    expect(periods.map(iso)).toEqual([
      {
        start: kst('2026-12-10T00:00:00').toISOString(),
        end: kst('2026-12-14T00:00:00').toISOString(),
      },
    ]);
  });

  it('limit을 넘으면 오래된 쪽부터 limit개만', () => {
    const periods = closedPeriodsAfter(
      base,
      kst('2026-12-01T00:00:00'),
      kst('2026-12-11T10:00:00'),
      2,
    );
    expect(periods.map((period) => period.end.toISOString())).toEqual([
      kst('2026-12-02T00:00:00').toISOString(),
      kst('2026-12-03T00:00:00').toISOString(),
    ]);
  });

  it('MANUAL은 빈 배열', () => {
    expect(
      closedPeriodsAfter(
        { ...base, cycle: PartnerSettlementCycle.MANUAL },
        kst('2026-12-01T00:00:00'),
        kst('2026-12-11T10:00:00'),
        31,
      ),
    ).toEqual([]);
  });
});

describe('settlementDueDates', () => {
  it('제때 발행: 실제 기한 = 원래 기한 = 기간 끝 + 입금 기한 일수', () => {
    const dates = settlementDueDates(
      kst('2026-12-11T00:00:00'),
      3,
      kst('2026-12-11T00:05:00'),
    );
    expect(dates.originalDueAt.toISOString()).toBe(
      kst('2026-12-14T00:00:00').toISOString(),
    );
    expect(dates.dueAt.toISOString()).toBe(dates.originalDueAt.toISOString());
  });

  it('늦게 발행: 실제 기한은 발행 시각 + 입금 기한 일수로 미뤄진다', () => {
    const dates = settlementDueDates(
      kst('2026-12-01T00:00:00'),
      3,
      kst('2026-12-11T10:00:00'),
    );
    expect(dates.originalDueAt.toISOString()).toBe(
      kst('2026-12-04T00:00:00').toISOString(),
    );
    expect(dates.dueAt.toISOString()).toBe(
      kst('2026-12-14T10:00:00').toISOString(),
    );
  });

  it('입금 기한 0일 + 늦게 발행: 발행 뒤 최소 1일은 준다', () => {
    const dates = settlementDueDates(
      kst('2026-12-11T00:00:00'),
      0,
      kst('2026-12-11T05:00:00'),
    );
    expect(dates.dueAt.toISOString()).toBe(
      kst('2026-12-12T05:00:00').toISOString(),
    );
  });
});
