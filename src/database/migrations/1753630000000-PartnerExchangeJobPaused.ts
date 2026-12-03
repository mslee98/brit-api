import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Gate 3 — 긴급 중단 시 Outbox Job PAUSED 상태.
 */
export class PartnerExchangeJobPaused1753630000000
  implements MigrationInterface
{
  name = 'PartnerExchangeJobPaused1753630000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "partner_exchange_jobs"
        DROP CONSTRAINT IF EXISTS "ck_partner_exchange_jobs_status"
    `);
    await queryRunner.query(`
      ALTER TABLE "partner_exchange_jobs"
        ADD CONSTRAINT "ck_partner_exchange_jobs_status"
        CHECK ("status" IN (
          'PENDING', 'CLAIMED', 'COMPLETED', 'FAILED', 'MANUAL_REVIEW', 'PAUSED'
        ))
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      UPDATE "partner_exchange_jobs"
      SET "status" = 'MANUAL_REVIEW'
      WHERE "status" = 'PAUSED'
    `);
    await queryRunner.query(`
      ALTER TABLE "partner_exchange_jobs"
        DROP CONSTRAINT IF EXISTS "ck_partner_exchange_jobs_status"
    `);
    await queryRunner.query(`
      ALTER TABLE "partner_exchange_jobs"
        ADD CONSTRAINT "ck_partner_exchange_jobs_status"
        CHECK ("status" IN (
          'PENDING', 'CLAIMED', 'COMPLETED', 'FAILED', 'MANUAL_REVIEW'
        ))
    `);
  }
}
