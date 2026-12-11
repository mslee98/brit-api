/**
 * 알림 대상 업무 종류.
 * 초기 범위는 가입 승인만. 분쟁·업체 전환은 해당 도메인 도입 시 추가.
 */
export enum NotificationEventType {
  /** 신규 가입 제출 → 관리자 승인 필요 */
  USER_REGISTRATION_REQUESTED = 'USER_REGISTRATION_REQUESTED',
  /**
   * 가입 승인 완료 → 신청자 수신(인앱·Push). PENDING도 로그인하므로 알림함에서 본다.
   * 링크는 `/home`이다(이미 로그인한 사용자를 로그인 화면으로 보내지 않는다).
   */
  USER_REGISTRATION_APPROVED = 'USER_REGISTRATION_APPROVED',
  /**
   * 가입 반려 → 신청자 수신(인앱·Push). REJECTED도 로그인하므로 알림함에서 본다.
   */
  USER_REGISTRATION_REJECTED = 'USER_REGISTRATION_REJECTED',
  /** 구매자 Apply → 판매자 */
  TRADE_REQUEST_CREATED = 'TRADE_REQUEST_CREATED',
  /** 판매자 Accept → 구매자 */
  TRADE_REQUEST_ACCEPTED = 'TRADE_REQUEST_ACCEPTED',
  /** 구매자 입금 신고 → 판매자 */
  TRADE_PAYMENT_REPORTED = 'TRADE_PAYMENT_REPORTED',
  /** 구매자 입금 신고 철회 → 판매자 */
  TRADE_PAYMENT_REPORT_WITHDRAWN = 'TRADE_PAYMENT_REPORT_WITHDRAWN',
  /** Trade COMPLETED → 구매자 */
  TRADE_COMPLETED = 'TRADE_COMPLETED',
  /** 판매자 거절 → 구매자 */
  TRADE_REQUEST_REJECTED = 'TRADE_REQUEST_REJECTED',
  /** 입금·요청 만료 → 구매·판매 */
  TRADE_EXPIRED = 'TRADE_EXPIRED',
  /** 거래 취소 → 구매·판매 */
  TRADE_CANCELLED = 'TRADE_CANCELLED',
  /** 분쟁 개시 → 구매·판매 */
  DISPUTE_OPENED = 'DISPUTE_OPENED',
  /** 분쟁 해결 → 구매·판매 */
  DISPUTE_RESOLVED = 'DISPUTE_RESOLVED',
  /** 업체 연결 claim 후 → claim된 BRIT 사용자 (승인 요청) */
  PARTNER_LINK_APPROVAL_REQUESTED = 'PARTNER_LINK_APPROVAL_REQUESTED',
  /** ACTIVE 사용자 계좌 변경 신청 → 관리자 */
  BANK_ACCOUNT_CHANGE_REQUESTED = 'BANK_ACCOUNT_CHANGE_REQUESTED',
  /** 업체 전환 대사 필요 → 관리자 */
  PARTNER_RECON_REQUIRED = 'PARTNER_RECON_REQUIRED',
  /** 업체 지급 작업(job)이 멈추거나 같은 오류를 반복 → 관리자 */
  PARTNER_EXCHANGE_JOB_ABNORMAL = 'PARTNER_EXCHANGE_JOB_ABNORMAL',
}
