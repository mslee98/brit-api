import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * AD-7 B 후속 — 정산 안정성 보강.
 *
 * - 은행 거래번호 중복 방지를 업체별에서 전역으로 넓힌다. 같은 법인 계좌 거래를 다른 업체 입금으로
 *   다시 등록하지 못하게 체인 Transfer와 같은 수준으로 막는다.
 * - 반환 기록을 건별 테이블(`partner_settlement_refunds`)로 남긴다. 기존 반환은
 *   `DEPOSIT_REFUND_RECORDED` 이력에서 옮긴다. 입금의 `refunded_krw_amount`는 합계 캐시로 그대로 둔다.
 * - 입금 증빙 `url`(공개 `/assets` 경로)을 `storage_key`(자산 루트 기준 상대 경로)로 바꾼다.
 *   새 증빙은 `/assets` 밖 `private/`에 저장하고 관리자 인증 API로만 내려준다.
 */
export class SettlementHardening1753740000000 implements MigrationInterface {
  name = 'SettlementHardening1753740000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX "ux_partner_settlement_deposits_bank_tx"`,
    );
    await queryRunner.query(`
      CREATE UNIQUE INDEX "ux_partner_settlement_deposits_bank_tx"
        ON "partner_settlement_deposits" ("bank_transaction_id")
        WHERE "bank_transaction_id" IS NOT NULL AND "status" <> 'CANCELED'
    `);

    await queryRunner.query(`
      CREATE TABLE "partner_settlement_refunds" (
        "id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        "deposit_id" UUID NOT NULL,
        "partner_id" UUID NOT NULL,
        "krw_amount" BIGINT NOT NULL,
        "refunded_at" TIMESTAMPTZ NOT NULL,
        "reference" VARCHAR(200),
        "reason" TEXT NOT NULL,
        "recorded_by_user_id" UUID NOT NULL,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "FK_partner_settlement_refunds_deposit"
          FOREIGN KEY ("deposit_id") REFERENCES "partner_settlement_deposits"("id") ON DELETE RESTRICT,
        CONSTRAINT "FK_partner_settlement_refunds_partner"
          FOREIGN KEY ("partner_id") REFERENCES "partners"("id") ON DELETE RESTRICT,
        CONSTRAINT "FK_partner_settlement_refunds_recorded_by"
          FOREIGN KEY ("recorded_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT,
        CONSTRAINT "ck_partner_settlement_refunds_amount" CHECK ("krw_amount" > 0)
      )
    `);
    await queryRunner.query(`
      CREATE INDEX "ix_partner_settlement_refunds_deposit"
        ON "partner_settlement_refunds" ("deposit_id", "created_at")
    `);
    await queryRunner.query(BACKFILL_PARTNER_SETTLEMENT_REFUNDS_SQL);

    await queryRunner.query(`
      ALTER TABLE "partner_settlement_deposit_files"
        RENAME COLUMN "url" TO "storage_key"
    `);
    await queryRunner.query(`
      UPDATE "partner_settlement_deposit_files"
         SET "storage_key" = ltrim("storage_key", '/')
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // 비공개(private/) 증빙은 공개 경로가 없다 — 옛 url 칸에는 상대 경로를 그대로 둔다
    await queryRunner.query(`
      UPDATE "partner_settlement_deposit_files"
         SET "storage_key" = '/' || "storage_key"
    `);
    await queryRunner.query(`
      ALTER TABLE "partner_settlement_deposit_files"
        RENAME COLUMN "storage_key" TO "url"
    `);
    await queryRunner.query(`DROP TABLE "partner_settlement_refunds"`);
    await queryRunner.query(
      `DROP INDEX "ux_partner_settlement_deposits_bank_tx"`,
    );
    await queryRunner.query(`
      CREATE UNIQUE INDEX "ux_partner_settlement_deposits_bank_tx"
        ON "partner_settlement_deposits" ("partner_id", "bank_transaction_id")
        WHERE "bank_transaction_id" IS NOT NULL AND "status" <> 'CANCELED'
    `);
  }
}

/** 반환 이력 → 반환 행. 이미 옮긴 이력(같은 입금·생성 시각)은 건너뛰어 다시 돌려도 안전하다 */
export const BACKFILL_PARTNER_SETTLEMENT_REFUNDS_SQL = `
  INSERT INTO "partner_settlement_refunds"
    ("deposit_id", "partner_id", "krw_amount", "refunded_at", "reference",
     "reason", "recorded_by_user_id", "created_at")
  SELECT e."entity_id",
         e."partner_id",
         (e."after_data"->>'krwAmount')::bigint,
         (e."after_data"->>'refundedAt')::timestamptz,
         NULLIF(e."after_data"->>'reference', ''),
         COALESCE(e."reason", ''),
         e."actor_user_id",
         e."created_at"
    FROM "partner_settlement_events" e
   WHERE e."entity_type" = 'DEPOSIT'
     AND e."action" = 'DEPOSIT_REFUND_RECORDED'
     AND e."actor_user_id" IS NOT NULL
     AND NOT EXISTS (
       SELECT 1 FROM "partner_settlement_refunds" r
        WHERE r."deposit_id" = e."entity_id" AND r."created_at" = e."created_at"
     )
`;
