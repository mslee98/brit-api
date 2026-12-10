import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

/** partner_settlement_deposit_files — 입금 증빙 파일 (이미지·PDF, 선택·복수) */
@Entity({ name: 'partner_settlement_deposit_files' })
@Index('ix_partner_settlement_deposit_files_deposit', ['depositId'])
export class PartnerSettlementDepositFileEntity {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id!: string;

  @Column({ type: 'uuid', name: 'deposit_id' })
  depositId!: string;

  @Column({ type: 'varchar', length: 500, name: 'url' })
  url!: string;

  @Column({ type: 'varchar', length: 100, name: 'mime_type' })
  mimeType!: string;

  @Column({ type: 'varchar', length: 255, name: 'original_name' })
  originalName!: string;

  @Column({ type: 'int', name: 'size_bytes' })
  sizeBytes!: number;

  @Column({ type: 'uuid', name: 'uploaded_by_user_id' })
  uploadedByUserId!: string;

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  createdAt!: Date;
}
