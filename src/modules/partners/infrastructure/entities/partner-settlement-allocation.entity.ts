import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

import { PartnerSettlementAllocationStatus } from '../../domain/enums/partner-settlement-allocation-status.enum';

/** partner_settlement_allocations — 입금 → 정산서 배분. 취소는 상태로만 남긴다 */
@Entity({ name: 'partner_settlement_allocations' })
@Index('ix_partner_settlement_allocations_deposit', ['depositId'])
@Index('ix_partner_settlement_allocations_statement', ['statementId'])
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
}
