import {
  KST_TIME_ZONE,
  kstDayRange,
  kstPeriodRange,
  previousKstRange,
  toKstDateString,
  type KstPeriod,
} from '../../../common/utils/kst-range.util';
import { DashboardPeriod } from '../domain/enums/dashboard-period.enum';
import { DashboardDomainException } from '../exceptions/dashboard.exceptions';

/** SQL 조건용 반열린 구간 `[start, end)` */
export type DashboardWindow = { start: Date; end: Date };

export type ResolvedDashboardRange = {
  current: DashboardWindow;
  previous: DashboardWindow | null;
  response: {
    range: {
      period: DashboardPeriod;
      /** ALL이면 null (처음부터) */
      from: string | null;
      to: string;
      timezone: string;
      partial: boolean;
    };
    previousRange: { from: string; to: string } | null;
  };
};

/** ALL의 시작 — 서비스 데이터보다 앞선 시각 */
const ALL_START = new Date('2000-01-01T00:00:00.000Z');

/**
 * period·date(KST) → 이번 구간과 직전 구간 (p0-admin-dashboard.md §2.2).
 * `date`가 없거나(ALL 제외) 미래면 DASHBOARD_INVALID_PERIOD.
 */
export function resolveDashboardRange(
  period: DashboardPeriod,
  date: string | undefined,
  now: Date,
): ResolvedDashboardRange {
  const today = kstDayRange(now);

  if (period === DashboardPeriod.ALL) {
    return {
      current: { start: ALL_START, end: today.end },
      previous: null,
      response: {
        range: {
          period,
          from: null,
          to: today.toDate,
          timezone: KST_TIME_ZONE,
          partial: true,
        },
        previousRange: null,
      },
    };
  }

  if (!date || date > toKstDateString(now)) {
    throw DashboardDomainException.invalidPeriod();
  }
  const kstPeriod = period as KstPeriod;
  const current = kstPeriodRange(kstPeriod, date);
  if (!current) {
    throw DashboardDomainException.invalidPeriod();
  }
  const previous = previousKstRange(kstPeriod, current);

  return {
    current: { start: current.start, end: current.end },
    previous: { start: previous.start, end: previous.end },
    response: {
      range: {
        period,
        from: current.fromDate,
        to: current.toDate,
        timezone: KST_TIME_ZONE,
        partial: current.end.getTime() > now.getTime(),
      },
      previousRange: { from: previous.fromDate, to: previous.toDate },
    },
  };
}
