import {
  parseKstDate,
  toKstDateString,
} from '../../../common/utils/kst-range.util';
import { PartnerSettlementCycle } from '../domain/enums/partner-settlement-cycle.enum';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/** 기간 계산에 필요한 정산 정책 값 */
export type SettlementPeriodPolicy = {
  cycle: PartnerSettlementCycle;
  weekday: number | null;
  monthDay: number | null;
  intervalDays: number | null;
  anchorDate: string | null;
  cutoffHour: number;
};

/** 반열린 `[start, end)` UTC 시각 */
export type SettlementPeriod = { start: Date; end: Date };

/** KST 날짜 `date`의 마감 기준 시각 (KST `cutoffHour`시) */
function boundaryOf(date: string, cutoffHour: number): Date {
  return new Date(
    (parseKstDate(date) as Date).getTime() + cutoffHour * HOUR_MS,
  );
}

/** `YYYY-MM-DD`에 일수를 더한다 (KST 날짜 그대로) */
function addDays(date: string, days: number): string {
  const [year, month, day] = date.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day + days))
    .toISOString()
    .slice(0, 10);
}

/** 1=월 … 7=일 */
function isoWeekday(date: string): number {
  const [year, month, day] = date.split('-').map(Number);
  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return weekday === 0 ? 7 : weekday;
}

function monthDate(year: number, month: number, day: number): string {
  return new Date(Date.UTC(year, month - 1, day)).toISOString().slice(0, 10);
}

/**
 * `now` 기준으로 가장 최근에 마감된 정산 기간.
 * 마감은 KST `cutoffHour`시. MANUAL이거나 아직 첫 구간이 끝나지 않았으면 null.
 *
 * - DAILY: 어제 기준 시각 ~ 오늘 기준 시각
 * - WEEKLY: 지난 `weekday` 기준 시각까지 7일
 * - MONTHLY: 지난 `monthDay`일 기준 시각까지 한 달
 * - EVERY_N_DAYS: `anchorDate`부터 N일 단위
 */
export function latestClosedPeriod(
  policy: SettlementPeriodPolicy,
  now: Date,
): SettlementPeriod | null {
  const cutoff = policy.cutoffHour;
  // 기준 시각을 빼면 '마감이 지난 마지막 KST 날짜'가 된다
  const lastClosedDate = toKstDateString(
    new Date(now.getTime() - cutoff * HOUR_MS),
  );

  switch (policy.cycle) {
    case PartnerSettlementCycle.MANUAL:
      return null;
    case PartnerSettlementCycle.DAILY: {
      const end = boundaryOf(lastClosedDate, cutoff);
      return { start: new Date(end.getTime() - DAY_MS), end };
    }
    case PartnerSettlementCycle.WEEKLY: {
      const weekday = policy.weekday as number;
      const back = (isoWeekday(lastClosedDate) - weekday + 7) % 7;
      const endDate = addDays(lastClosedDate, -back);
      return {
        start: boundaryOf(addDays(endDate, -7), cutoff),
        end: boundaryOf(endDate, cutoff),
      };
    }
    case PartnerSettlementCycle.MONTHLY: {
      const monthDay = policy.monthDay as number;
      const [year, month, day] = lastClosedDate.split('-').map(Number);
      const endMonthOffset = day >= monthDay ? 0 : -1;
      const endDate = monthDate(year, month + endMonthOffset, monthDay);
      const startDate = monthDate(year, month + endMonthOffset - 1, monthDay);
      return {
        start: boundaryOf(startDate, cutoff),
        end: boundaryOf(endDate, cutoff),
      };
    }
    case PartnerSettlementCycle.EVERY_N_DAYS: {
      const intervalMs = (policy.intervalDays as number) * DAY_MS;
      const anchor = boundaryOf(policy.anchorDate as string, cutoff);
      const elapsed = now.getTime() - anchor.getTime();
      if (elapsed < intervalMs) {
        return null;
      }
      const end = new Date(
        anchor.getTime() + Math.floor(elapsed / intervalMs) * intervalMs,
      );
      return { start: new Date(end.getTime() - intervalMs), end };
    }
  }
}

/** 입금 기한 = 기간 끝 + `paymentDueDays`일 */
export function settlementDueAt(periodEnd: Date, paymentDueDays: number): Date {
  return new Date(periodEnd.getTime() + paymentDueDays * DAY_MS);
}
