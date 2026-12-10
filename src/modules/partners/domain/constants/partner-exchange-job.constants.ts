/** B4-4 partner_exchange_jobs Worker */
export const PARTNER_EXCHANGE_JOB_INTERVAL_MS = 2_000;
export const PARTNER_EXCHANGE_JOB_BATCH_SIZE = 20;
export const PARTNER_EXCHANGE_JOB_LEASE_MS = 30_000;
/** 이 횟수 이상 비종료면 Exchange → RECONCILIATION_REQUIRED */
export const PARTNER_EXCHANGE_JOB_RECON_AFTER_ATTEMPTS = 20;
/** 워커가 job 처리 중 예외로 끝났을 때 남기는 lastErrorCode */
export const PARTNER_EXCHANGE_JOB_WORKER_EXCEPTION = 'WORKER_EXCEPTION';
/**
 * 예외가 연달아 나고 시도 횟수가 이 값 이상이면 「지급 작업 이상」으로 본다 (AD-8).
 * 예외 경로는 대사 전환(RECON_AFTER_ATTEMPTS)을 타지 않아 알림이 없으면 조용히 반복된다.
 */
export const PARTNER_EXCHANGE_JOB_ABNORMAL_RETRY_ATTEMPTS = 3;
/** 대사 대기 중 저빈도 STATUS 주기 */
export const PARTNER_EXCHANGE_JOB_RECON_BACKOFF_MS = 60 * 60 * 1000;

export const PARTNER_EXCHANGE_JOB_BACKOFF_MS = [
  2_000, 5_000, 15_000, 30_000, 60_000, 120_000, 300_000, 600_000,
] as const;
