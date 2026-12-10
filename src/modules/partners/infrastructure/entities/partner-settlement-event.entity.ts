import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

import {
  PartnerSettlementEntityType,
  PartnerSettlementEventAction,
} from '../../domain/enums/partner-settlement-event.enum';

/** partner_settlement_events — 정산 상태 변경 이력 (누가·언제·왜·전후 값) */
@Entity({ name: 'partner_settlement_events' })
@Index('ix_partner_settlement_events_entity', [
  'entityType',
  'entityId',
  'createdAt',
])
@Index('ix_partner_settlement_events_partner', ['partnerId', 'createdAt'])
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
}
