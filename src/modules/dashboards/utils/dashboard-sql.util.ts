import { KST_TIME_ZONE } from '../../../common/utils/kst-range.util';

/**
 * 추이 버킷 키 SQL — `col`을 KST로 바꿔 버킷 첫 날 `YYYY-MM-DD`로 (p0-admin-dashboard.md §2.3).
 * `unitParam`은 'day'·'week'·'month'가 들어 있는 바인딩 자리(예: '$3'). WEEK는 PostgreSQL 기본 = 월요일.
 * 기간 조건(WHERE)에는 쓰지 않는다 — 인덱스를 쓰도록 `col >= $1 AND col < $2`로 따로 건다.
 */
export function kstBucketKeySql(column: string, unitParam: string): string {
  return `to_char(date_trunc(${unitParam}, ${column} AT TIME ZONE '${KST_TIME_ZONE}'), 'YYYY-MM-DD')`;
}
