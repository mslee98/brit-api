import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * B5-1 — REDEEM Intent exchange_type + Outbox DEBIT job type.
 */
export class B51RedeemIntentHold1753610000000 implements MigrationInterface {
  name = 'B51RedeemIntentHold1753610000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "partner_payment_intents"
        ADD COLUMN IF NOT EXISTS "exchange_type" VARCHAR(20) NOT NULL DEFAULT 'CHARGE'
    `);
    await queryRunner.query(`
      UPDATE "partner_payment_intents"
      SET "exchange_type" = 'CHARGE'
      WHERE "exchange_type" IS NULL OR "exchange_type" = ''
    `);
    await queryRunner.query(`
      ALTER TABLE "partner_payment_intents"
        ALTER COLUMN "exchange_type" SET DEFAULT 'CHARGE'
    `);
    await queryRunner.query(`
      DO $$ BEGIN
        ALTER TABLE "partner_payment_intents"
          ADD CONSTRAINT "ck_partner_payment_intents_exchange_type"
          CHECK ("exchange_type" IN ('CHARGE', 'REDEEM'));
      EXCEPTION WHEN duplicate_object THEN NULL;
      END $$
    `);

    await queryRunner.query(`
      ALTER TABLE "partner_exchange_jobs"
        DROP CONSTRAINT IF EXISTS "ck_partner_exchange_jobs_type"
    `);
    await queryRunner.query(`
      ALTER TABLE "partner_exchange_jobs"
        ADD CONSTRAINT "ck_partner_exchange_jobs_type"
        CHECK ("job_type" IN ('CREDIT', 'DEBIT', 'STATUS_SYNC', 'SETTLE'))
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "partner_exchange_jobs"
        DROP CONSTRAINT IF EXISTS "ck_partner_exchange_jobs_type"
    `);
    await queryRunner.query(`
      ALTER TABLE "partner_exchange_jobs"
        ADD CONSTRAINT "ck_partner_exchange_jobs_type"
        CHECK ("job_type" IN ('CREDIT', 'STATUS_SYNC', 'SETTLE'))
    `);
    await queryRunner.query(`
      ALTER TABLE "partner_payment_intents"
        DROP CONSTRAINT IF EXISTS "ck_partner_payment_intents_exchange_type"
    `);
    await queryRunner.query(`
      ALTER TABLE "partner_payment_intents"
        DROP COLUMN IF EXISTS "exchange_type"
    `);
  }
}
