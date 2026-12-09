/** 회원별 상위 기준 (p0-admin-dashboard.md §3.6) */
export enum MemberTopRank {
  /** 완료 구매 금액 */
  BUY = 'BUY',
  /** 완료 판매 금액 */
  SELL = 'SELL',
  /** 구매자·판매자로 걸린 분쟁 건수 */
  DISPUTE = 'DISPUTE',
  /** 구매자·판매자로 걸린 취소 건수 */
  CANCEL = 'CANCEL',
}
