/** 정산서 자동 생성 주기 */
export const PARTNER_SETTLEMENT_SCHEDULER_INTERVAL_MS = 5 * 60 * 1000;

/** 입금 증빙 파일 — 이미지·PDF, 파일당 10MB, 요청당 5개, 입금당 20개 */
export const SETTLEMENT_EVIDENCE_MAX_BYTES = 10 * 1024 * 1024;
export const SETTLEMENT_EVIDENCE_MAX_FILES_PER_REQUEST = 5;
export const SETTLEMENT_EVIDENCE_MAX_FILES_PER_DEPOSIT = 20;
export const SETTLEMENT_EVIDENCE_EXTENSIONS: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'application/pdf': '.pdf',
};

/** 입금 시각이 지금보다 이만큼까지 앞서도 받아 준다 (시계 차) */
export const SETTLEMENT_DEPOSIT_FUTURE_TOLERANCE_MS = 5 * 60 * 1000;

/** 정산서 무효로 항목이 풀릴 때 남기는 값 */
export const SETTLEMENT_ITEM_RELEASE_STATEMENT_VOIDED = 'STATEMENT_VOIDED';
