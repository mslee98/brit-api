import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

/** partner_settlement_deposit_files — 입금 증빙 파일 (이미지·PDF, 선택·복수, 비공개) */
@Entity({ name: 'partner_settlement_deposit_files' })
@Index('ix_partner_settlement_deposit_files_deposit', ['depositId'])
export class PartnerSettlementDepositFileEntity {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id!: string;

  @Column({ type: 'uuid', name: 'deposit_id' })
  depositId!: string;

  /**
   * 자산 루트 기준 상대 경로. 새 증빙은 `private/settlements/…`(정적 서빙 밖)이고
   * 관리자 다운로드 API로만 내려준다. 비공개 전환 전 파일은 `assets/settlements/…`에 남아 있다.
   */
  @Column({ type: 'varchar', length: 500, name: 'storage_key' })
  storageKey!: string;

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
