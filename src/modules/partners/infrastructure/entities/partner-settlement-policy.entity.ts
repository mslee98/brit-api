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

import { PartnerSettlementCycle } from '../../domain/enums/partner-settlement-cycle.enum';
import { PartnerSettlementPolicySource } from '../../domain/enums/partner-settlement-policy-source.enum';
import { PartnerEntity } from './partner.entity';
import { UserEntity } from '../../../users/infrastructure/entities/user.entity';

/**
 * partner_settlement_policies — 업체 단위 정산 정책 이력 (AD-7 B).
 * 바꿀 때마다 새 행을 넣고 지금 정책 1건만 `is_current`. 수수료 정책은 산정만 맡는다.
 */
@Entity({ name: 'partner_settlement_policies' })
@Index('ix_partner_settlement_policies_partner_created', [
  'partnerId',
  'createdAt',
])
@Index('ux_partner_settlement_policies_current', ['partnerId'], {
  unique: true,
  where: '"is_current"',
})
@Check(
  'ck_partner_settlement_policies_cycle',
  `"cycle" IN ('DAILY', 'WEEKLY', 'MONTHLY', 'EVERY_N_DAYS', 'MANUAL')`,
)
@Check(
  'ck_partner_settlement_policies_source',
  `"source" IN ('DEFAULT', 'MIGRATED', 'ADMIN')`,
)
@Check(
  'ck_partner_settlement_policies_weekday',
  `("cycle" = 'WEEKLY' AND "weekday" BETWEEN 1 AND 7) OR ("cycle" <> 'WEEKLY' AND "weekday" IS NULL)`,
)
@Check(
  'ck_partner_settlement_policies_month_day',
  `("cycle" = 'MONTHLY' AND "month_day" BETWEEN 1 AND 28) OR ("cycle" <> 'MONTHLY' AND "month_day" IS NULL)`,
)
@Check(
  'ck_partner_settlement_policies_interval',
  `("cycle" = 'EVERY_N_DAYS' AND "interval_days" BETWEEN 2 AND 90 AND "anchor_date" IS NOT NULL) OR ("cycle" <> 'EVERY_N_DAYS' AND "interval_days" IS NULL AND "anchor_date" IS NULL)`,
)
@Check(
  'ck_partner_settlement_policies_cutoff',
  `"cutoff_hour" BETWEEN 0 AND 23`,
)
@Check(
  'ck_partner_settlement_policies_due',
  `"payment_due_days" BETWEEN 0 AND 60`,
)
export class PartnerSettlementPolicyEntity {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id!: string;

  @Column({ type: 'uuid', name: 'partner_id' })
  partnerId!: string;

  @Column({ type: 'varchar', length: 20, name: 'cycle' })
  cycle!: PartnerSettlementCycle;

  /** WEEKLY: 1=월 … 7=일 — 이 요일 기준 시간에 지난 7일을 마감 */
  @Column({ type: 'smallint', name: 'weekday', nullable: true })
  weekday!: number | null;

  /** MONTHLY: 1–28 — 매달 이 날 기준 시간에 지난 한 달을 마감 */
  @Column({ type: 'smallint', name: 'month_day', nullable: true })
  monthDay!: number | null;

  /** EVERY_N_DAYS: 2–90 */
  @Column({ type: 'smallint', name: 'interval_days', nullable: true })
  intervalDays!: number | null;

  /** EVERY_N_DAYS: 첫 구간 시작 KST 날짜 `YYYY-MM-DD` */
  @Column({ type: 'date', name: 'anchor_date', nullable: true })
  anchorDate!: string | null;

  /** 마감 기준 시각 (KST 0–23시) */
  @Column({ type: 'smallint', name: 'cutoff_hour', default: 0 })
  cutoffHour!: number;

  /** 기간 끝에서 입금 기한까지 일수 */
  @Column({ type: 'smallint', name: 'payment_due_days', default: 3 })
  paymentDueDays!: number;

  @Column({ type: 'varchar', length: 20, name: 'source' })
  source!: PartnerSettlementPolicySource;

  @Column({ type: 'boolean', name: 'is_current', default: true })
  isCurrent!: boolean;

  /** 이관 때 CHARGE/REDEEM 정산 값이 달라 사람 확인이 필요한 정책 */
  @Column({ type: 'boolean', name: 'requires_review', default: false })
  requiresReview!: boolean;

  @Column({ type: 'text', name: 'review_note', nullable: true })
  reviewNote!: string | null;

  @Column({ type: 'text', name: 'reason', nullable: true })
  reason!: string | null;

  @Column({ type: 'uuid', name: 'created_by_user_id', nullable: true })
  createdByUserId!: string | null;

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  createdAt!: Date;

  // 외래키 — 마이그레이션과 같은 이름으로 선언해 synchronize가 지우지 않게 한다 (조회에는 쓰지 않는다)
  @ManyToOne(() => PartnerEntity, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({
    name: 'partner_id',
    foreignKeyConstraintName: 'FK_partner_settlement_policies_partner',
  })
  partner!: PartnerEntity;

  @ManyToOne(() => UserEntity, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({
    name: 'created_by_user_id',
    foreignKeyConstraintName: 'FK_partner_settlement_policies_created_by',
  })
  createdByUser!: UserEntity | null;
}
