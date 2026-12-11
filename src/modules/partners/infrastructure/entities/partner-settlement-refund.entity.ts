import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

/**
 * partner_settlement_refunds — 실제로 돌려준 돈 (건별).
 * 미배분 금액 안에서만 기록하고, 입금의 `refunded_krw_amount`는 이 행들의 합계 캐시다.
 * 입금 확인 취소(시스템 기록 정정)와는 별개다.
 */
@Entity({ name: 'partner_settlement_refunds' })
@Index('ix_partner_settlement_refunds_deposit', ['depositId', 'createdAt'])
export class PartnerSettlementRefundEntity {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id!: string;

  @Column({ type: 'uuid', name: 'deposit_id' })
  depositId!: string;

  @Column({ type: 'uuid', name: 'partner_id' })
  partnerId!: string;

  @Column({ type: 'bigint', name: 'krw_amount' })
  krwAmount!: string;

  @Column({ type: 'timestamptz', name: 'refunded_at' })
  refundedAt!: Date;

  /** 송금 식별값 (은행 거래번호·TXID 등) */
  @Column({ type: 'varchar', length: 200, name: 'reference', nullable: true })
  reference!: string | null;

  @Column({ type: 'text', name: 'reason' })
  reason!: string;

  @Column({ type: 'uuid', name: 'recorded_by_user_id' })
  recordedByUserId!: string;

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  createdAt!: Date;
}
