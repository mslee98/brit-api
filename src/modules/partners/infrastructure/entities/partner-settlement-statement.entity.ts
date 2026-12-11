import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

import { PartnerSettlementGenerationType } from '../../domain/enums/partner-settlement-generation-type.enum';
import { PartnerSettlementStatementStatus } from '../../domain/enums/partner-settlement-statement-status.enum';
import { PartnerSettlementVoidReason } from '../../domain/enums/partner-settlement-void-reason.enum';

/**
 * partner_settlement_statements — 기간 집계 정산서 (AD-7 B).
 * 금액은 원(= Coin) 단위 bigint. 미납금은 이 정산서에 남고 다음 정산서로 넘어가지 않는다.
 */
@Entity({ name: 'partner_settlement_statements' })
@Index(
  'ux_partner_settlement_statements_period',
  ['partnerId', 'periodStart', 'periodEnd'],
  { unique: true, where: `"status" <> 'VOID'` },
)
@Index('ux_partner_settlement_statements_number', ['statementNumber'], {
  unique: true,
})
export class PartnerSettlementStatementEntity {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id!: string;

  @Column({ type: 'varchar', length: 40, name: 'statement_number' })
  statementNumber!: string;

  @Column({ type: 'uuid', name: 'partner_id' })
  partnerId!: string;

  @Column({ type: 'uuid', name: 'settlement_policy_id' })
  settlementPolicyId!: string;

  /** 만들 때의 정책 값 — 정책이 바뀌어도 이 정산서는 그대로 */
  @Column({ type: 'jsonb', name: 'policy_snapshot' })
  policySnapshot!: Record<string, unknown>;

  @Column({ type: 'timestamptz', name: 'period_start' })
  periodStart!: Date;

  /** 제외 경계 */
  @Column({ type: 'timestamptz', name: 'period_end' })
  periodEnd!: Date;

  /** 실제 입금 기한 — 늦게 발행했으면 유예를 보장하려 원래 기한보다 뒤일 수 있다 */
  @Column({ type: 'timestamptz', name: 'due_at' })
  dueAt!: Date;

  /** 원래 입금 기한 = 기간 끝 + 정책 입금 기한 일수 */
  @Column({ type: 'timestamptz', name: 'original_due_at' })
  originalDueAt!: Date;

  @Column({ type: 'varchar', length: 20, name: 'generation_type' })
  generationType!: PartnerSettlementGenerationType;

  @Column({ type: 'int', name: 'current_count' })
  currentCount!: number;

  @Column({ type: 'bigint', name: 'current_amount' })
  currentAmount!: string;

  @Column({ type: 'int', name: 'carried_count' })
  carriedCount!: number;

  @Column({ type: 'bigint', name: 'carried_amount' })
  carriedAmount!: string;

  @Column({ type: 'bigint', name: 'total_amount' })
  totalAmount!: string;

  /** 유효 배분 합 (캐시 — 배분이 바뀌는 트랜잭션에서 다시 계산) */
  @Column({ type: 'bigint', name: 'paid_amount', default: 0 })
  paidAmount!: string;

  @Column({ type: 'varchar', length: 20, name: 'status' })
  status!: PartnerSettlementStatementStatus;

  @Column({ type: 'timestamptz', name: 'paid_at', nullable: true })
  paidAt!: Date | null;

  @Column({ type: 'timestamptz', name: 'voided_at', nullable: true })
  voidedAt!: Date | null;

  @Column({ type: 'uuid', name: 'voided_by_user_id', nullable: true })
  voidedByUserId!: string | null;

  @Column({
    type: 'varchar',
    length: 20,
    name: 'void_reason_code',
    nullable: true,
  })
  voidReasonCode!: PartnerSettlementVoidReason | null;

  @Column({ type: 'text', name: 'void_reason', nullable: true })
  voidReason!: string | null;

  /** 스케줄러가 만들면 null */
  @Column({ type: 'uuid', name: 'created_by_user_id', nullable: true })
  createdByUserId!: string | null;

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ type: 'timestamptz', name: 'updated_at' })
  updatedAt!: Date;
}
