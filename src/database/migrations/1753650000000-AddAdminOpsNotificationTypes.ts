import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Admin 운영 알림 — 계좌 변경·업체 대사.
 * synchronize와 병행될 수 있어 DO 블록으로 멱등.
 */
export class AddAdminOpsNotificationTypes1753650000000
  implements MigrationInterface
{
  name = 'AddAdminOpsNotificationTypes1753650000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DO $$ BEGIN
        ALTER TYPE "notification_event_type"
          ADD VALUE IF NOT EXISTS 'BANK_ACCOUNT_CHANGE_REQUESTED';
      EXCEPTION
        WHEN duplicate_object THEN NULL;
      END $$
    `);
    await queryRunner.query(`
      DO $$ BEGIN
        ALTER TYPE "notification_event_type"
          ADD VALUE IF NOT EXISTS 'PARTNER_RECON_REQUIRED';
      EXCEPTION
        WHEN duplicate_object THEN NULL;
      END $$
    `);
    await queryRunner.query(`
      DO $$ BEGIN
        ALTER TYPE "notification_reference_type"
          ADD VALUE IF NOT EXISTS 'PARTNER_EXCHANGE';
      EXCEPTION
        WHEN duplicate_object THEN NULL;
      END $$
    `);
  }

  public async down(): Promise<void> {
    // Postgres enum 값 제거는 복잡하므로 no-op
  }
}
