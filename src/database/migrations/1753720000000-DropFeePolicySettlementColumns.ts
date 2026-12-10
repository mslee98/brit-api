import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * AD-7 B 2단계 — 수수료 정책의 정산 필드를 지운다.
 * 값은 `1753710000000-AddPartnerSettlements`가 업체 정산 정책으로 옮겼고,
 * 수수료 정책은 수수료 산정만 맡는다.
 *
 * down은 컬럼을 되살리고 지금 업체 정산 정책 값으로 채운다.
 * 옛 컬럼이 표현 못 하는 주기(EVERY_N_DAYS·MANUAL)는 예전 기본값(WEEKLY·월요일)으로 둔다.
 */
export class DropFeePolicySettlementColumns1753720000000 implements MigrationInterface {
  name = 'DropFeePolicySettlementColumns1753720000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "partner_fee_policies"
        DROP CONSTRAINT IF EXISTS "ck_partner_fee_policies_cycle",
        DROP COLUMN "settlement_cycle",
        DROP COLUMN "settlement_weekday",
        DROP COLUMN "payment_due_days"
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "partner_fee_policies"
        ADD COLUMN "settlement_cycle" VARCHAR(20) NOT NULL DEFAULT 'WEEKLY',
        ADD COLUMN "settlement_weekday" SMALLINT,
        ADD COLUMN "payment_due_days" SMALLINT NOT NULL DEFAULT 3,
        ADD CONSTRAINT "ck_partner_fee_policies_cycle"
          CHECK ("settlement_cycle" IN ('DAILY', 'WEEKLY', 'MONTHLY'))
    `);
    await queryRunner.query(`
      UPDATE "partner_fee_policies" fp
         SET "settlement_cycle" = CASE
               WHEN sp."cycle" IN ('DAILY', 'WEEKLY', 'MONTHLY') THEN sp."cycle"
               ELSE 'WEEKLY'
             END,
             "settlement_weekday" = CASE
               WHEN sp."cycle" = 'WEEKLY' THEN sp."weekday"
               WHEN sp."cycle" IN ('DAILY', 'MONTHLY') THEN NULL
               ELSE 1
             END,
             "payment_due_days" = sp."payment_due_days"
        FROM "partner_settlement_policies" sp
       WHERE sp."partner_id" = fp."partner_id"
         AND sp."is_current"
    `);
  }
}
