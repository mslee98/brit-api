/** support_conversations.ops_status — Admin 운영상태 (도메인 status와 분리) */
export enum SupportOpsStatus {
  QUEUED = 'QUEUED',
  IN_PROGRESS = 'IN_PROGRESS',
  WAITING_EXTERNAL = 'WAITING_EXTERNAL',
  ON_HOLD = 'ON_HOLD',
  DONE = 'DONE',
}
