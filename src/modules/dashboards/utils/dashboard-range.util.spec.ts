import { BadRequestException } from '@nestjs/common';

import { DashboardPeriod } from '../domain/enums/dashboard-period.enum';
import { DashboardBucket } from '../domain/enums/dashboard-bucket.enum';
import {
  dashboardBucketKey,
  resolveDashboardBuckets,
  resolveDashboardRange,
} from './dashboard-range.util';

describe('resolveDashboardRange', () => {
  // 2026-12-09 14:00 KST
  const now = new Date('2026-12-09T05:00:00.000Z');

  it('WEEK: 이번 주(월~일)와 지난주, 진행 중이면 partial', () => {
    const resolved = resolveDashboardRange(
      DashboardPeriod.WEEK,
      '2026-12-09',
      now,
    );
    expect(resolved.response.range).toMatchObject({
      from: '2026-12-07',
      to: '2026-12-13',
      timezone: 'Asia/Seoul',
      partial: true,
    });
    expect(resolved.response.previousRange).toEqual({
      from: '2026-11-30',
      to: '2026-12-06',
    });
    expect(resolved.current.start.toISOString()).toBe(
      '2026-12-06T15:00:00.000Z',
    );
  });

  it('지난 달은 partial이 아니다', () => {
    const resolved = resolveDashboardRange(
      DashboardPeriod.MONTH,
      '2026-11-15',
      now,
    );
    expect(resolved.response.range.partial).toBe(false);
    expect(resolved.response.previousRange).toEqual({
      from: '2026-10-01',
      to: '2026-10-31',
    });
  });

  it('ALL: 시작 없음, 직전 구간 없음', () => {
    const resolved = resolveDashboardRange(DashboardPeriod.ALL, undefined, now);
    expect(resolved.previous).toBeNull();
    expect(resolved.response.range.from).toBeNull();
    expect(resolved.response.range.to).toBe('2026-12-09');
  });

  it.each([
    ['날짜 없음', undefined],
    ['미래 날짜', '2026-12-10'],
    ['달력에 없는 날짜', '2026-02-30'],
  ])('%s → DASHBOARD_INVALID_PERIOD', (_label, date) => {
    let thrown: unknown;
    try {
      resolveDashboardRange(DashboardPeriod.DAY, date, now);
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(BadRequestException);
    expect((thrown as BadRequestException).getResponse()).toMatchObject({
      code: 'DASHBOARD_INVALID_PERIOD',
    });
  });
});

describe('resolveDashboardBuckets', () => {
  const now = new Date('2026-12-09T05:00:00.000Z');

  it('WEEK: from·to를 포함하는 주 전체를 월요일 키로 덮는다', () => {
    const resolved = resolveDashboardBuckets(
      DashboardBucket.WEEK,
      '2026-11-25',
      '2026-12-09',
      now,
    );
    expect(resolved.keys).toEqual(['2026-11-23', '2026-11-30', '2026-12-07']);
    expect(resolved.window.start.toISOString()).toBe(
      '2026-11-22T15:00:00.000Z',
    );
    expect(resolved.window.end.toISOString()).toBe('2026-12-13T15:00:00.000Z');
  });

  it('MONTH 키는 달 첫 날, 시각 → 버킷 키', () => {
    const resolved = resolveDashboardBuckets(
      DashboardBucket.MONTH,
      '2026-10-15',
      '2026-12-01',
      now,
    );
    expect(resolved.keys).toEqual(['2026-10-01', '2026-11-01', '2026-12-01']);
    // 2026-11-30 23:30 KST
    expect(
      dashboardBucketKey(
        DashboardBucket.MONTH,
        new Date('2026-11-30T14:30:00.000Z'),
      ),
    ).toBe('2026-11-01');
  });

  it('DAY 93칸 → DASHBOARD_RANGE_TOO_LARGE · from > to → DASHBOARD_INVALID_PERIOD', () => {
    const codeOf = (fn: () => unknown) => {
      try {
        fn();
      } catch (error) {
        return (error as BadRequestException).getResponse();
      }
      return null;
    };
    expect(
      codeOf(() =>
        resolveDashboardBuckets(
          DashboardBucket.DAY,
          '2026-09-08',
          '2026-12-09',
          now,
        ),
      ),
    ).toMatchObject({ code: 'DASHBOARD_RANGE_TOO_LARGE' });
    expect(
      resolveDashboardBuckets(
        DashboardBucket.DAY,
        '2026-09-09',
        '2026-12-09',
        now,
      ).keys,
    ).toHaveLength(92);
    expect(
      codeOf(() =>
        resolveDashboardBuckets(
          DashboardBucket.DAY,
          '2026-12-09',
          '2026-12-01',
          now,
        ),
      ),
    ).toMatchObject({ code: 'DASHBOARD_INVALID_PERIOD' });
  });
});
