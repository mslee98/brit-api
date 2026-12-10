/**
 * 키 회전 유예 시간.
 * 회전 직후 이전 키를 바로 폐기하지 않고 이 시간 동안 함께 인정·병행 서명한다.
 * 업체가 새 키를 서버에 배포할 시간을 주기 위함이다.
 */
export const PARTNER_SECRET_ROTATION_GRACE_MS = 24 * 60 * 60 * 1000;

/** 유예 중인 이전 키 서명을 함께 보낼 때 쓰는 헤더 (Webhook·Operations 공통) */
export const BRIT_PREVIOUS_SIGNATURE_HEADER = 'X-Brit-Signature-Previous';
export const BRIT_PREVIOUS_KEY_ID_HEADER = 'X-Brit-Key-Id-Previous';
