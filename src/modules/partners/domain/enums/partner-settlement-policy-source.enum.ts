/** partner_settlement_policies.source — 정책이 어디서 왔나 */
export enum PartnerSettlementPolicySource {
  /** 업체 생성·이관 시 기본값(일 정산) */
  DEFAULT = 'DEFAULT',
  /** 수수료 정책의 옛 정산 필드에서 옮김 */
  MIGRATED = 'MIGRATED',
  /** 관리자가 바꿈 */
  ADMIN = 'ADMIN',
}
