/** partner_settlement_statements.generation_type */
export enum PartnerSettlementGenerationType {
  SCHEDULED = 'SCHEDULED',
  MANUAL = 'MANUAL',
  /** 정산 적용 전 미정산 수수료를 따로 묶는 최초 정산 */
  INITIAL = 'INITIAL',
}
