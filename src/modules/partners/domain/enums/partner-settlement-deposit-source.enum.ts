/** partner_settlement_deposits.source — MVP는 관리자 수동 확인만. 은행·체인 API는 후속 */
export enum PartnerSettlementDepositSource {
  MANUAL = 'MANUAL',
  BANK_API = 'BANK_API',
  CHAIN_API = 'CHAIN_API',
}
