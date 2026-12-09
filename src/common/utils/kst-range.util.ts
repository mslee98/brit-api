/**
 * 한국 시간(KST, UTC+9) 날짜 경계. 대시보드·요약 집계의 '오늘·이번 주·이번 달' 기준 (p0-admin-dashboard.md §2.2).
 *
 * - 한국은 서머타임이 없어 +9시간 고정 오프셋으로 계산한다.
 * - 모든 구간은 반열린 `[start, end)` UTC 시각이다. SQL은 `col >= start AND col < end`.
 * - 주는 월요일 시작 (D-6).
 */
export const KST_TIME_ZONE = 'Asia/Seoul';

const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

export type KstPeriod = 'DAY' | 'WEEK' | 'MONTH';

export type KstRange = {
  /** 구간 시작 (포함), UTC 시각 */
  start: Date;
  /** 구간 끝 (제외), UTC 시각 */
  end: Date;
  /** 첫 날 (KST `YYYY-MM-DD`) */
  fromDate: string;
  /** 마지막 날 (KST `YYYY-MM-DD`, 포함) */
  toDate: string;
};

/** UTC 시각 → 그 시각의 KST 날짜 `YYYY-MM-DD` */
export function toKstDateString(at: Date): string {
  return new Date(at.getTime() + KST_OFFSET_MS).toISOString().slice(0, 10);
}

/** KST 날짜 `YYYY-MM-DD` → 그 날 KST 00:00의 UTC 시각. 형식·달력이 틀리면 null */
export function parseKstDate(date: string): Date | null {
  const match = DATE_PATTERN.exec(date);
  if (!match) {
    return null;
  }
  const [year, month, day] = [
    Number(match[1]),
    Number(match[2]),
    Number(match[3]),
  ];
  const utcMidnight = Date.UTC(year, month - 1, day);
  const check = new Date(utcMidnight);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return null;
  }
  return new Date(utcMidnight - KST_OFFSET_MS);
}

function rangeFrom(start: Date, end: Date): KstRange {
  return {
    start,
    end,
    fromDate: toKstDateString(start),
    toDate: toKstDateString(new Date(end.getTime() - 1)),
  };
}

/** `at`이 속한 KST 하루 */
export function kstDayRange(at: Date): KstRange {
  const kstMidnight = parseKstDate(toKstDateString(at)) as Date;
  return rangeFrom(kstMidnight, new Date(kstMidnight.getTime() + DAY_MS));
}

/** KST 날짜 `date`를 포함하는 하루·주(월요일 시작)·달. `date`가 틀리면 null */
export function kstPeriodRange(
  period: KstPeriod,
  date: string,
): KstRange | null {
  const dayStart = parseKstDate(date);
  if (!dayStart) {
    return null;
  }
  if (period === 'DAY') {
    return rangeFrom(dayStart, new Date(dayStart.getTime() + DAY_MS));
  }
  if (period === 'WEEK') {
    // dayStart + 9h = KST 00:00을 UTC 필드로 읽은 값. getUTCDay: 0=일 … 6=토
    const weekday = new Date(dayStart.getTime() + KST_OFFSET_MS).getUTCDay();
    const daysSinceMonday = (weekday + 6) % 7;
    const start = new Date(dayStart.getTime() - daysSinceMonday * DAY_MS);
    return rangeFrom(start, new Date(start.getTime() + 7 * DAY_MS));
  }
  const [year, month] = date.split('-').map(Number);
  const start = new Date(Date.UTC(year, month - 1, 1) - KST_OFFSET_MS);
  const end = new Date(Date.UTC(year, month, 1) - KST_OFFSET_MS);
  return rangeFrom(start, end);
}

/** 같은 길이의 바로 앞 구간 (D-7). 달은 '지난달 전체' */
export function previousKstRange(period: KstPeriod, range: KstRange): KstRange {
  const lastDayOfPrevious = toKstDateString(
    new Date(range.start.getTime() - 1),
  );
  return kstPeriodRange(period, lastDayOfPrevious) as KstRange;
}
