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

import { PartnerSettlementAllocationStatus } from '../../domain/enums/partner-settlement-allocation-status.enum';
import { PartnerEntity } from './partner.entity';
import { PartnerSettlementDepositEntity } from './partner-settlement-deposit.entity';
import { PartnerSettlementStatementEntity } from './partner-settlement-statement.entity';
import { UserEntity } from '../../../users/infrastructure/entities/user.entity';

/** partner_settlement_allocations — 입금 → 정산서 배분. 취소는 상태로만 남긴다 */
@Entity({ name: 'partner_settlement_allocations' })
@Index('ix_partner_settlement_allocations_deposit', ['depositId'])
@Index('ix_partner_settlement_allocations_statement', ['statementId'])
@Check(
  'ck_partner_settlement_allocations_status',
  `"status" IN ('ACTIVE', 'CANCELED')`,
)
@Check('ck_partner_settlement_allocations_amount', `"krw_amount" > 0`)
export class PartnerSettlementAllocationEntity {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id!: string;

  @Column({ type: 'uuid', name: 'partner_id' })
  partnerId!: string;

  @Column({ type: 'uuid', name: 'deposit_id' })
  depositId!: string;

  @Column({ type: 'uuid', name: 'statement_id' })
  statementId!: string;

  @Column({ type: 'bigint', name: 'krw_amount' })
  krwAmount!: string;

  @Column({ type: 'varchar', length: 20, name: 'status' })
  status!: PartnerSettlementAllocationStatus;

  @Column({ type: 'uuid', name: 'created_by_user_id' })
  createdByUserId!: string;

  @Column({ type: 'timestamptz', name: 'canceled_at', nullable: true })
  canceledAt!: Date | null;

  @Column({ type: 'uuid', name: 'canceled_by_user_id', nullable: true })
  canceledByUserId!: string | null;

  @Column({ type: 'text', name: 'cancel_reason', nullable: true })
  cancelReason!: string | null;

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  createdAt!: Date;

  // 외래키 — 마이그레이션과 같은 이름으로 선언해 synchronize가 지우지 않게 한다 (조회에는 쓰지 않는다)
  @ManyToOne(() => PartnerEntity, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({
    name: 'partner_id',
    foreignKeyConstraintName: 'FK_partner_settlement_allocations_partner',
  })
  partner!: PartnerEntity;

  @ManyToOne(() => PartnerSettlementDepositEntity, {
    onDelete: 'RESTRICT',
    nullable: false,
  })
  @JoinColumn({
    name: 'deposit_id',
    foreignKeyConstraintName: 'FK_partner_settlement_allocations_deposit',
  })
  deposit!: PartnerSettlementDepositEntity;

  @ManyToOne(() => PartnerSettlementStatementEntity, {
    onDelete: 'RESTRICT',
    nullable: false,
  })
  @JoinColumn({
    name: 'statement_id',
    foreignKeyConstraintName: 'FK_partner_settlement_allocations_statement',
  })
  statement!: PartnerSettlementStatementEntity;

  @ManyToOne(() => UserEntity, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({
    name: 'created_by_user_id',
    foreignKeyConstraintName: 'FK_partner_settlement_allocations_created_by',
  })
  createdByUser!: UserEntity;

  @ManyToOne(() => UserEntity, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({
    name: 'canceled_by_user_id',
    foreignKeyConstraintName: 'FK_partner_settlement_allocations_canceled_by',
  })
  canceledByUser!: UserEntity | null;
}
