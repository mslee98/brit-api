import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';

import { UserEntity } from '../../../users/infrastructure/entities/user.entity';
import { SupportMessageAuthorType } from '../../domain/enums/support-message-author-type.enum';
import { SupportConversationEntity } from './support-conversation.entity';

/**
 * support_messages — 일반 CS 채팅·내부메모.
 * 고객 API는 is_internal=false만 노출.
 */
@Entity({ name: 'support_messages' })
@Index('ix_support_messages_conversation_created', [
  'conversationId',
  'createdAt',
])
export class SupportMessageEntity {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id!: string;

  @Column({ type: 'uuid', name: 'conversation_id' })
  conversationId!: string;

  @ManyToOne(() => SupportConversationEntity, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'conversation_id', referencedColumnName: 'id' })
  conversation!: SupportConversationEntity;

  @Column({
    type: 'enum',
    enum: SupportMessageAuthorType,
    enumName: 'support_message_author_type',
    name: 'author_type',
  })
  authorType!: SupportMessageAuthorType;

  @Column({ type: 'uuid', name: 'author_id', nullable: true })
  authorId!: string | null;

  @ManyToOne(() => UserEntity, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'author_id', referencedColumnName: 'id' })
  author!: UserEntity | null;

  @Column({ type: 'text', name: 'body' })
  body!: string;

  @Column({ type: 'boolean', name: 'is_internal', default: false })
  isInternal!: boolean;

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  createdAt!: Date;
}
