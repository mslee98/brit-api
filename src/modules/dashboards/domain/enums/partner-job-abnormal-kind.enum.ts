/** 업체 지급 작업 이상 종류 (p0-admin-dashboard.md §4.9 · AD-8) */
export enum PartnerJobAbnormalKind {
  /** 작업이 멈춤 (작업·거래 종류 불일치 등). 자동 재시도 없음 */
  FAILED = 'FAILED',
  /** 업체 결과 확인 대기 중 저빈도 재조회 */
  MANUAL_REVIEW = 'MANUAL_REVIEW',
  /** 같은 예외로 계속 다시 시도 중 */
  RETRYING = 'RETRYING',
  /** 긴급 중단으로 보류 (의도된 정지) */
  PAUSED = 'PAUSED',
}
