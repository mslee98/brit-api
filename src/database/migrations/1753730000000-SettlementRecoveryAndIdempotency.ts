import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * AD-7 B 후속 — 누락 기간 복구·최초 정산·지연 발행 유예, 입금 멱등성 내용 비교.
 *
 * - 정산서 `generation_type`에 최초 정산(`INITIAL`)을 더한다.
 * - 정산서 `original_due_at`: 원래 기한(기간 끝 + 입금 기한 일수). `due_at`은 늦게 발행했을 때
 *   유예를 보장한 실제 기한이다. 기존 행은 `due_at`으로 채운다(Nullable 추가 → Backfill → NOT NULL).
 * - 입금 `request_hash`: 같은 Idempotency-Key 재요청이 같은 내용인지 비교한다. 기존 행은 null.
 *
 * down은 최초 정산을 수동 생성(MANUAL)으로 바꾼 뒤 제약을 되돌린다.
 */
export class SettlementRecoveryAndIdempotency1753730000000 implements MigrationInterface {
  name = 'SettlementRecoveryAndIdempotency1753730000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "partner_settlement_statements"
        DROP CONSTRAINT "ck_partner_settlement_statements_generation",
        ADD CONSTRAINT "ck_partner_settlement_statements_generation"
          CHECK ("generation_type" IN ('SCHEDULED', 'MANUAL', 'INITIAL')),
        ADD COLUMN "original_due_at" TIMESTAMPTZ NULL
    `);
    await queryRunner.query(`
      UPDATE "partner_settlement_statements" SET "original_due_at" = "due_at"
    `);
    await queryRunner.query(`
      ALTER TABLE "partner_settlement_statements"
        ALTER COLUMN "original_due_at" SET NOT NULL
    `);
    await queryRunner.query(`
      ALTER TABLE "partner_settlement_deposits"
        ADD COLUMN "request_hash" VARCHAR(64) NULL
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "partner_settlement_deposits" DROP COLUMN "request_hash"
    `);
    await queryRunner.query(`
      UPDATE "partner_settlement_statements"
         SET "generation_type" = 'MANUAL'
       WHERE "generation_type" = 'INITIAL'
    `);
    await queryRunner.query(`
      ALTER TABLE "partner_settlement_statements"
        DROP COLUMN "original_due_at",
        DROP CONSTRAINT "ck_partner_settlement_statements_generation",
        ADD CONSTRAINT "ck_partner_settlement_statements_generation"
          CHECK ("generation_type" IN ('SCHEDULED', 'MANUAL'))
    `);
  }
}
