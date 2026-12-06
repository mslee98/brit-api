import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

import { UserEntity } from '../../../users/infrastructure/entities/user.entity';
import { SupportConversationStatus } from '../../domain/enums/support-conversation-status.enum';
import { SupportEscalatedTo } from '../../domain/enums/support-escalated-to.enum';
import { SupportOpsStatus } from '../../domain/enums/support-ops-status.enum';

/**
 * support_conversations — 일반 CS 상담 세션.
 * 분쟁(trade_disputes)과 테이블·종결 분리.
 */
@Entity({ name: 'support_conversations' })
@Index('ix_support_conversations_user_status', ['userId', 'status'])
@Index('ix_support_conversations_assignee_status', [
  'assigneeAdminId',
  'status',
])
@Index('ix_support_conversations_last_message', ['lastMessageAt'])
export class SupportConversationEntity {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id!: string;

  @Column({ type: 'uuid', name: 'user_id' })
  userId!: string;

  @ManyToOne(() => UserEntity, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'user_id', referencedColumnName: 'id' })
  user!: UserEntity;

  @Column({
    type: 'enum',
    enum: SupportConversationStatus,
    enumName: 'support_conversation_status',
    name: 'status',
  })
  status!: SupportConversationStatus;

  @Column({
    type: 'enum',
    enum: SupportOpsStatus,
    enumName: 'support_ops_status',
    name: 'ops_status',
  })
  opsStatus!: SupportOpsStatus;

  @Column({ type: 'varchar', length: 80, name: 'topic', nullable: true })
  topic!: string | null;

  @Column({ type: 'varchar', length: 120, name: 'leaf_id', nullable: true })
  leafId!: string | null;

  @Column({ type: 'uuid', name: 'trade_id', nullable: true })
  tradeId!: string | null;

  @Column({ type: 'varchar', length: 80, name: 'source', nullable: true })
  source!: string | null;

  @Column({ type: 'uuid', name: 'assignee_admin_id', nullable: true })
  assigneeAdminId!: string | null;

  @ManyToOne(() => UserEntity, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'assignee_admin_id', referencedColumnName: 'id' })
  assigneeAdmin!: UserEntity | null;

  @Column({ type: 'uuid', name: 'escalated_dispute_id', nullable: true })
  escalatedDisputeId!: string | null;

  @Column({
    type: 'enum',
    enum: SupportEscalatedTo,
    enumName: 'support_escalated_to',
    name: 'escalated_to',
    nullable: true,
  })
  escalatedTo!: SupportEscalatedTo | null;

  @Column({ type: 'timestamptz', name: 'last_message_at' })
  lastMessageAt!: Date;

  @Column({ type: 'timestamptz', name: 'assigned_at', nullable: true })
  assignedAt!: Date | null;

  @Column({ type: 'timestamptz', name: 'closed_at', nullable: true })
  closedAt!: Date | null;

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ type: 'timestamptz', name: 'updated_at' })
  updatedAt!: Date;
}
