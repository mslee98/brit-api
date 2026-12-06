/** support_conversations.status — 일반 CS 세션 도메인 상태 */
export enum SupportConversationStatus {
  OPEN = 'OPEN',
  ASSIGNED = 'ASSIGNED',
  WAITING_USER = 'WAITING_USER',
  WAITING_OPS = 'WAITING_OPS',
  ESCALATED = 'ESCALATED',
  CLOSED = 'CLOSED',
}

/** 열린(재사용·큐) 상태 */
export const OPEN_SUPPORT_STATUSES: SupportConversationStatus[] = [
  SupportConversationStatus.OPEN,
  SupportConversationStatus.ASSIGNED,
  SupportConversationStatus.WAITING_USER,
  SupportConversationStatus.WAITING_OPS,
  SupportConversationStatus.ESCALATED,
];
