import {
  Column,
  Entity,
  JoinColumn,
  OneToOne,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm';

import { UserEntity } from '../../../users/infrastructure/entities/user.entity';

/**
 * 계정 단위 Web Push preference.
 * 인앱 알림함과 분리 — Push outbox만 필터한다.
 */
@Entity({ name: 'user_notification_preferences' })
export class UserNotificationPreferencesEntity {
  @PrimaryColumn({ type: 'uuid', name: 'user_id' })
  userId!: string;

  @OneToOne(() => UserEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id', referencedColumnName: 'id' })
  user!: UserEntity;

  @Column({ type: 'boolean', name: 'trade_push', default: true })
  tradePush!: boolean;

  @Column({ type: 'boolean', name: 'dispute_push', default: true })
  disputePush!: boolean;

  @Column({ type: 'boolean', name: 'registration_push', default: true })
  registrationPush!: boolean;

  @UpdateDateColumn({ type: 'timestamptz', name: 'updated_at' })
  updatedAt!: Date;
}
