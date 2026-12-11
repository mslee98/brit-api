import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';

import { PartnerEntity } from './partner.entity';
import { PartnerSettlementDepositEntity } from './partner-settlement-deposit.entity';
import { UserEntity } from '../../../users/infrastructure/entities/user.entity';

/**
 * partner_settlement_refunds — 실제로 돌려준 돈 (건별).
 * 미배분 금액 안에서만 기록하고, 입금의 `refunded_krw_amount`는 이 행들의 합계 캐시다.
 * 입금 확인 취소(시스템 기록 정정)와는 별개다.
 */
@Entity({ name: 'partner_settlement_refunds' })
@Index('ix_partner_settlement_refunds_deposit', ['depositId', 'createdAt'])
@Check('ck_partner_settlement_refunds_amount', `"krw_amount" > 0`)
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

  // 외래키 — 마이그레이션과 같은 이름으로 선언해 synchronize가 지우지 않게 한다 (조회에는 쓰지 않는다)
  @ManyToOne(() => PartnerSettlementDepositEntity, {
    onDelete: 'RESTRICT',
    nullable: false,
  })
  @JoinColumn({
    name: 'deposit_id',
    foreignKeyConstraintName: 'FK_partner_settlement_refunds_deposit',
  })
  deposit!: PartnerSettlementDepositEntity;

  @ManyToOne(() => PartnerEntity, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({
    name: 'partner_id',
    foreignKeyConstraintName: 'FK_partner_settlement_refunds_partner',
  })
  partner!: PartnerEntity;

  @ManyToOne(() => UserEntity, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({
    name: 'recorded_by_user_id',
    foreignKeyConstraintName: 'FK_partner_settlement_refunds_recorded_by',
  })
  recordedByUser!: UserEntity;
}
