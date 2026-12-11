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

import { PartnerFeeAccrualEntity } from './partner-fee-accrual.entity';
import { PartnerSettlementStatementEntity } from './partner-settlement-statement.entity';
import { PartnerEntity } from './partner.entity';

/**
 * partner_settlement_statement_items — 수수료 1건의 정산 귀속 이력 (삭제하지 않음).
 * 유효 귀속(`released_at IS NULL`)은 수수료당 하나 — 중복 청구를 DB가 막는다.
 */
@Entity({ name: 'partner_settlement_statement_items' })
@Index('ux_partner_settlement_items_active_accrual', ['accrualId'], {
  unique: true,
  where: '"released_at" IS NULL',
})
@Index('ix_partner_settlement_items_statement', ['statementId'])
@Check('ck_partner_settlement_items_fee', `"fee_amount" >= 0`)
export class PartnerSettlementStatementItemEntity {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id!: string;

  @Column({ type: 'uuid', name: 'statement_id' })
  statementId!: string;

  @Column({ type: 'uuid', name: 'accrual_id' })
  accrualId!: string;

  @Column({ type: 'uuid', name: 'partner_id' })
  partnerId!: string;

  @Column({ type: 'bigint', name: 'fee_amount' })
  feeAmount!: string;

  /** 수수료 최초 발생 시각 (스냅샷) */
  @Column({ type: 'timestamptz', name: 'accrued_at' })
  accruedAt!: Date;

  /** 정산 기간 시작 전에 발생해 넘어온 건 */
  @Column({ type: 'boolean', name: 'is_carried_over' })
  isCarriedOver!: boolean;

  /** 정산서 무효로 풀려난 시각 — 풀린 수수료는 다음 정산서로 이월된다 */
  @Column({ type: 'timestamptz', name: 'released_at', nullable: true })
  releasedAt!: Date | null;

  @Column({
    type: 'varchar',
    length: 40,
    name: 'release_reason',
    nullable: true,
  })
  releaseReason!: string | null;

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  createdAt!: Date;

  // 외래키 — 마이그레이션과 같은 이름으로 선언해 synchronize가 지우지 않게 한다 (조회에는 쓰지 않는다)
  @ManyToOne(() => PartnerSettlementStatementEntity, {
    onDelete: 'RESTRICT',
    nullable: false,
  })
  @JoinColumn({
    name: 'statement_id',
    foreignKeyConstraintName: 'FK_partner_settlement_items_statement',
  })
  statement!: PartnerSettlementStatementEntity;

  @ManyToOne(() => PartnerFeeAccrualEntity, {
    onDelete: 'RESTRICT',
    nullable: false,
  })
  @JoinColumn({
    name: 'accrual_id',
    foreignKeyConstraintName: 'FK_partner_settlement_items_accrual',
  })
  accrual!: PartnerFeeAccrualEntity;

  @ManyToOne(() => PartnerEntity, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({
    name: 'partner_id',
    foreignKeyConstraintName: 'FK_partner_settlement_items_partner',
  })
  partner!: PartnerEntity;
}
