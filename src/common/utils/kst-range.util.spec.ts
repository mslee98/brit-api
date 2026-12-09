import {
  kstDayRange,
  kstPeriodRange,
  parseKstDate,
  previousKstRange,
  toKstDateString,
} from './kst-range.util';

describe('kst-range.util', () => {
  it('KST 자정 직전·직후 UTC 시각을 서로 다른 KST 날짜로 본다', () => {
    // 2026-12-08 23:59:59 KST = 14:59:59Z, 2026-12-09 00:00 KST = 15:00Z
    expect(toKstDateString(new Date('2026-12-08T14:59:59.999Z'))).toBe(
      '2026-12-08',
    );
    expect(toKstDateString(new Date('2026-12-08T15:00:00.000Z'))).toBe(
      '2026-12-09',
    );
  });

  it('kstDayRange: UTC 날짜가 전날이어도 KST 하루 [00:00, 다음 날 00:00)을 준다', () => {
    const range = kstDayRange(new Date('2026-12-08T16:30:00.000Z')); // 12-09 01:30 KST
    expect(range.start.toISOString()).toBe('2026-12-08T15:00:00.000Z');
    expect(range.end.toISOString()).toBe('2026-12-09T15:00:00.000Z');
    expect(range.fromDate).toBe('2026-12-09');
    expect(range.toDate).toBe('2026-12-09');
  });

  it('parseKstDate: 형식이나 달력이 틀리면 null', () => {
    expect(parseKstDate('2026-02-30')).toBeNull();
    expect(parseKstDate('2026-2-3')).toBeNull();
    expect(parseKstDate('2026-12-09')?.toISOString()).toBe(
      '2026-12-08T15:00:00.000Z',
    );
  });

  it('WEEK: 월요일 시작, 일요일도 그 주에 속한다', () => {
    // 2026-12-09 수요일, 2026-12-13 일요일
    const wed = kstPeriodRange('WEEK', '2026-12-09')!;
    const sun = kstPeriodRange('WEEK', '2026-12-13')!;
    expect(wed.fromDate).toBe('2026-12-07');
    expect(wed.toDate).toBe('2026-12-13');
    expect(sun.fromDate).toBe('2026-12-07');
    expect(wed.start.toISOString()).toBe('2026-12-06T15:00:00.000Z');
  });

  it('MONTH: 연말을 넘기는 달 끝 경계', () => {
    const dec = kstPeriodRange('MONTH', '2026-12-31')!;
    expect(dec.fromDate).toBe('2026-12-01');
    expect(dec.toDate).toBe('2026-12-31');
    expect(dec.end.toISOString()).toBe('2026-12-31T15:00:00.000Z');
  });

  it('previousKstRange: 같은 단위의 바로 앞 구간 (윤년 2월 포함)', () => {
    const mar = kstPeriodRange('MONTH', '2028-03-15')!;
    const feb = previousKstRange('MONTH', mar);
    expect(feb.fromDate).toBe('2028-02-01');
    expect(feb.toDate).toBe('2028-02-29');

    const week = previousKstRange(
      'WEEK',
      kstPeriodRange('WEEK', '2026-12-09')!,
    );
    expect(week.fromDate).toBe('2026-11-30');
    expect(week.toDate).toBe('2026-12-06');

    const day = previousKstRange('DAY', kstPeriodRange('DAY', '2027-01-01')!);
    expect(day.fromDate).toBe('2026-12-31');
  });
});
