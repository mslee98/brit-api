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

import {
  PartnerSettlementEntityType,
  PartnerSettlementEventAction,
} from '../../domain/enums/partner-settlement-event.enum';
import { PartnerEntity } from './partner.entity';
import { UserEntity } from '../../../users/infrastructure/entities/user.entity';

/** partner_settlement_events — 정산 상태 변경 이력 (누가·언제·왜·전후 값) */
@Entity({ name: 'partner_settlement_events' })
@Index('ix_partner_settlement_events_entity', [
  'entityType',
  'entityId',
  'createdAt',
])
@Index('ix_partner_settlement_events_partner', ['partnerId', 'createdAt'])
@Check(
  'ck_partner_settlement_events_entity',
  `"entity_type" IN ('POLICY', 'STATEMENT', 'DEPOSIT', 'ALLOCATION')`,
)
export class PartnerSettlementEventEntity {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id!: string;

  @Column({ type: 'uuid', name: 'partner_id' })
  partnerId!: string;

  @Column({ type: 'varchar', length: 20, name: 'entity_type' })
  entityType!: PartnerSettlementEntityType;

  @Column({ type: 'uuid', name: 'entity_id' })
  entityId!: string;

  @Column({ type: 'varchar', length: 40, name: 'action' })
  action!: PartnerSettlementEventAction;

  @Column({ type: 'varchar', length: 20, name: 'from_status', nullable: true })
  fromStatus!: string | null;

  @Column({ type: 'varchar', length: 20, name: 'to_status', nullable: true })
  toStatus!: string | null;

  @Column({ type: 'jsonb', name: 'before_data', nullable: true })
  beforeData!: Record<string, unknown> | null;

  @Column({ type: 'jsonb', name: 'after_data', nullable: true })
  afterData!: Record<string, unknown> | null;

  @Column({ type: 'text', name: 'reason', nullable: true })
  reason!: string | null;

  /** 스케줄러면 null */
  @Column({ type: 'uuid', name: 'actor_user_id', nullable: true })
  actorUserId!: string | null;

  @Column({ type: 'varchar', length: 64, name: 'ip_address', nullable: true })
  ipAddress!: string | null;

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  createdAt!: Date;

  // 외래키 — 마이그레이션과 같은 이름으로 선언해 synchronize가 지우지 않게 한다 (조회에는 쓰지 않는다)
  @ManyToOne(() => PartnerEntity, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({
    name: 'partner_id',
    foreignKeyConstraintName: 'FK_partner_settlement_events_partner',
  })
  partner!: PartnerEntity;

  @ManyToOne(() => UserEntity, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({
    name: 'actor_user_id',
    foreignKeyConstraintName: 'FK_partner_settlement_events_actor',
  })
  actorUser!: UserEntity | null;
}
