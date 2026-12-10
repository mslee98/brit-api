import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * AD-7 B 업체 정산 — 정산 정책(업체 단위) · 정산서 · 정산 항목 · 입금 · 증빙 · 배분 · 이력.
 *
 * 기존 수수료 정책의 정산 필드(settlement_cycle·settlement_weekday·payment_due_days)를
 * 업체 정산 정책으로 옮긴다.
 * - 아직 유효한 정책들의 정산 값이 한 가지 → 그 값(MIGRATED)
 * - 정책 없음 → 일 정산(DEFAULT)
 * - 값이 갈림(CHARGE/REDEEM 상이 등) → 가장 최근 정책 값 + requires_review
 */
/**
 * 업체마다 지금 정산 정책 1건을 만든다 (이미 있는 업체는 건너뜀).
 * 아직 유효한 수수료 정책들의 정산 값이 한 가지면 그 값, 없으면 일 정산, 갈리면 최근 값 + 확인 필요.
 * 통합 테스트가 이관 규칙을 검증하려고 export한다.
 */
export const SEED_PARTNER_SETTLEMENT_POLICIES_SQL = `
      WITH live AS (
        SELECT partner_id, settlement_cycle, settlement_weekday, payment_due_days,
               effective_from, created_at
          FROM partner_fee_policies
         WHERE is_active
           AND (effective_to IS NULL OR effective_to > now())
      ),
      combos AS (
        SELECT partner_id,
               COUNT(DISTINCT concat_ws('|', settlement_cycle, settlement_weekday, payment_due_days)) AS variants,
               string_agg(
                 DISTINCT concat(
                   settlement_cycle,
                   CASE WHEN settlement_weekday IS NULL THEN '' ELSE concat('(요일 ', settlement_weekday, ')') END,
                   ' 기한 ', payment_due_days, '일'
                 ),
                 ' / '
               ) AS note
          FROM live
         GROUP BY partner_id
      ),
      latest AS (
        SELECT DISTINCT ON (partner_id) *
          FROM live
         ORDER BY partner_id, effective_from DESC, created_at DESC
      )
      INSERT INTO partner_settlement_policies (
        partner_id, cycle, weekday, month_day, cutoff_hour, payment_due_days,
        source, is_current, requires_review, review_note, reason
      )
      SELECT p.id,
             COALESCE(l.settlement_cycle, 'DAILY'),
             CASE WHEN l.settlement_cycle = 'WEEKLY' THEN COALESCE(l.settlement_weekday, 1) END,
             CASE WHEN l.settlement_cycle = 'MONTHLY' THEN 1 END,
             0,
             COALESCE(l.payment_due_days, 3),
             CASE WHEN l.partner_id IS NULL THEN 'DEFAULT' ELSE 'MIGRATED' END,
             true,
             COALESCE(c.variants, 0) > 1,
             CASE WHEN COALESCE(c.variants, 0) > 1
                  THEN concat('수수료 정책마다 정산 값이 달라요: ', c.note, '. 가장 최근 정책 값으로 옮겼어요.')
             END,
             CASE WHEN l.partner_id IS NULL
                  THEN '업체 정산 정책 도입 — 기본 일 정산'
                  ELSE '업체 정산 정책 도입 — 수수료 정책의 정산 값에서 이관'
             END
        FROM partners p
        LEFT JOIN latest l ON l.partner_id = p.id
        LEFT JOIN combos c ON c.partner_id = p.id
    WHERE NOT EXISTS (
      SELECT 1 FROM partner_settlement_policies existing
       WHERE existing.partner_id = p.id AND existing.is_current
    )
`;

export class AddPartnerSettlements1753710000000 implements MigrationInterface {
  name = 'AddPartnerSettlements1753710000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "partner_settlement_policies" (
        "id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        "partner_id" UUID NOT NULL,
        "cycle" VARCHAR(20) NOT NULL,
        "weekday" SMALLINT,
        "month_day" SMALLINT,
        "interval_days" SMALLINT,
        "anchor_date" DATE,
        "cutoff_hour" SMALLINT NOT NULL DEFAULT 0,
        "payment_due_days" SMALLINT NOT NULL DEFAULT 3,
        "source" VARCHAR(20) NOT NULL,
        "is_current" BOOLEAN NOT NULL DEFAULT true,
        "requires_review" BOOLEAN NOT NULL DEFAULT false,
        "review_note" TEXT,
        "reason" TEXT,
        "created_by_user_id" UUID,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "FK_partner_settlement_policies_partner"
          FOREIGN KEY ("partner_id") REFERENCES "partners"("id") ON DELETE RESTRICT,
        CONSTRAINT "FK_partner_settlement_policies_created_by"
          FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT,
        CONSTRAINT "ck_partner_settlement_policies_cycle"
          CHECK ("cycle" IN ('DAILY', 'WEEKLY', 'MONTHLY', 'EVERY_N_DAYS', 'MANUAL')),
        CONSTRAINT "ck_partner_settlement_policies_source"
          CHECK ("source" IN ('DEFAULT', 'MIGRATED', 'ADMIN')),
        CONSTRAINT "ck_partner_settlement_policies_weekday"
          CHECK (
            ("cycle" = 'WEEKLY' AND "weekday" BETWEEN 1 AND 7)
            OR ("cycle" <> 'WEEKLY' AND "weekday" IS NULL)
          ),
        CONSTRAINT "ck_partner_settlement_policies_month_day"
          CHECK (
            ("cycle" = 'MONTHLY' AND "month_day" BETWEEN 1 AND 28)
            OR ("cycle" <> 'MONTHLY' AND "month_day" IS NULL)
          ),
        CONSTRAINT "ck_partner_settlement_policies_interval"
          CHECK (
            ("cycle" = 'EVERY_N_DAYS' AND "interval_days" BETWEEN 2 AND 90 AND "anchor_date" IS NOT NULL)
            OR ("cycle" <> 'EVERY_N_DAYS' AND "interval_days" IS NULL AND "anchor_date" IS NULL)
          ),
        CONSTRAINT "ck_partner_settlement_policies_cutoff"
          CHECK ("cutoff_hour" BETWEEN 0 AND 23),
        CONSTRAINT "ck_partner_settlement_policies_due"
          CHECK ("payment_due_days" BETWEEN 0 AND 60)
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX "ux_partner_settlement_policies_current"
        ON "partner_settlement_policies" ("partner_id") WHERE "is_current"
    `);
    await queryRunner.query(`
      CREATE INDEX "ix_partner_settlement_policies_partner_created"
        ON "partner_settlement_policies" ("partner_id", "created_at" DESC)
    `);

    await queryRunner.query(`
      CREATE TABLE "partner_settlement_statements" (
        "id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        "statement_number" VARCHAR(40) NOT NULL,
        "partner_id" UUID NOT NULL,
        "settlement_policy_id" UUID NOT NULL,
        "policy_snapshot" JSONB NOT NULL,
        "period_start" TIMESTAMPTZ NOT NULL,
        "period_end" TIMESTAMPTZ NOT NULL,
        "due_at" TIMESTAMPTZ NOT NULL,
        "generation_type" VARCHAR(20) NOT NULL,
        "current_count" INTEGER NOT NULL,
        "current_amount" BIGINT NOT NULL,
        "carried_count" INTEGER NOT NULL,
        "carried_amount" BIGINT NOT NULL,
        "total_amount" BIGINT NOT NULL,
        "paid_amount" BIGINT NOT NULL DEFAULT 0,
        "status" VARCHAR(20) NOT NULL,
        "paid_at" TIMESTAMPTZ,
        "voided_at" TIMESTAMPTZ,
        "voided_by_user_id" UUID,
        "void_reason_code" VARCHAR(20),
        "void_reason" TEXT,
        "created_by_user_id" UUID,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "FK_partner_settlement_statements_partner"
          FOREIGN KEY ("partner_id") REFERENCES "partners"("id") ON DELETE RESTRICT,
        CONSTRAINT "FK_partner_settlement_statements_policy"
          FOREIGN KEY ("settlement_policy_id") REFERENCES "partner_settlement_policies"("id") ON DELETE RESTRICT,
        CONSTRAINT "FK_partner_settlement_statements_voided_by"
          FOREIGN KEY ("voided_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT,
        CONSTRAINT "FK_partner_settlement_statements_created_by"
          FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT,
        CONSTRAINT "ck_partner_settlement_statements_status"
          CHECK ("status" IN ('ISSUED', 'PARTIALLY_PAID', 'PAID', 'VOID')),
        CONSTRAINT "ck_partner_settlement_statements_generation"
          CHECK ("generation_type" IN ('SCHEDULED', 'MANUAL')),
        CONSTRAINT "ck_partner_settlement_statements_void_reason"
          CHECK ("void_reason_code" IS NULL OR "void_reason_code" IN ('DUPLICATE', 'WRONG_PERIOD', 'WRONG_AMOUNT', 'OTHER')),
        CONSTRAINT "ck_partner_settlement_statements_period"
          CHECK ("period_end" > "period_start"),
        CONSTRAINT "ck_partner_settlement_statements_amounts"
          CHECK (
            "current_count" >= 0 AND "carried_count" >= 0
            AND "current_amount" >= 0 AND "carried_amount" >= 0
            AND "total_amount" = "current_amount" + "carried_amount"
          ),
        CONSTRAINT "ck_partner_settlement_statements_paid"
          CHECK ("paid_amount" >= 0 AND "paid_amount" <= "total_amount")
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX "ux_partner_settlement_statements_number"
        ON "partner_settlement_statements" ("statement_number")
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX "ux_partner_settlement_statements_period"
        ON "partner_settlement_statements" ("partner_id", "period_start", "period_end")
        WHERE "status" <> 'VOID'
    `);
    await queryRunner.query(`
      CREATE INDEX "ix_partner_settlement_statements_partner_period"
        ON "partner_settlement_statements" ("partner_id", "period_end" DESC)
    `);

    await queryRunner.query(`
      CREATE TABLE "partner_settlement_statement_items" (
        "id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        "statement_id" UUID NOT NULL,
        "accrual_id" UUID NOT NULL,
        "partner_id" UUID NOT NULL,
        "fee_amount" BIGINT NOT NULL,
        "accrued_at" TIMESTAMPTZ NOT NULL,
        "is_carried_over" BOOLEAN NOT NULL,
        "released_at" TIMESTAMPTZ,
        "release_reason" VARCHAR(40),
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "FK_partner_settlement_items_statement"
          FOREIGN KEY ("statement_id") REFERENCES "partner_settlement_statements"("id") ON DELETE RESTRICT,
        CONSTRAINT "FK_partner_settlement_items_accrual"
          FOREIGN KEY ("accrual_id") REFERENCES "partner_fee_accruals"("id") ON DELETE RESTRICT,
        CONSTRAINT "FK_partner_settlement_items_partner"
          FOREIGN KEY ("partner_id") REFERENCES "partners"("id") ON DELETE RESTRICT,
        CONSTRAINT "ck_partner_settlement_items_fee"
          CHECK ("fee_amount" >= 0)
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX "ux_partner_settlement_items_active_accrual"
        ON "partner_settlement_statement_items" ("accrual_id")
        WHERE "released_at" IS NULL
    `);
    await queryRunner.query(`
      CREATE INDEX "ix_partner_settlement_items_statement"
        ON "partner_settlement_statement_items" ("statement_id")
    `);

    await queryRunner.query(`
      CREATE TABLE "partner_settlement_deposits" (
        "id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        "deposit_number" VARCHAR(40) NOT NULL,
        "partner_id" UUID NOT NULL,
        "method" VARCHAR(20) NOT NULL,
        "source" VARCHAR(20) NOT NULL DEFAULT 'MANUAL',
        "external_reference" VARCHAR(200),
        "krw_amount" BIGINT NOT NULL,
        "deposited_at" TIMESTAMPTZ NOT NULL,
        "network" VARCHAR(30),
        "tx_hash" VARCHAR(120),
        "event_index" INTEGER,
        "asset_amount" NUMERIC(38, 6),
        "from_address" VARCHAR(120),
        "to_address" VARCHAR(120),
        "exchange_rate" NUMERIC(18, 4),
        "depositor_name" VARCHAR(100),
        "bank_transaction_id" VARCHAR(100),
        "memo" TEXT,
        "status" VARCHAR(20) NOT NULL,
        "allocated_krw_amount" BIGINT NOT NULL DEFAULT 0,
        "refunded_krw_amount" BIGINT NOT NULL DEFAULT 0,
        "idempotency_key" VARCHAR(100) NOT NULL,
        "recorded_by_user_id" UUID NOT NULL,
        "canceled_at" TIMESTAMPTZ,
        "canceled_by_user_id" UUID,
        "cancel_reason" TEXT,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "FK_partner_settlement_deposits_partner"
          FOREIGN KEY ("partner_id") REFERENCES "partners"("id") ON DELETE RESTRICT,
        CONSTRAINT "FK_partner_settlement_deposits_recorded_by"
          FOREIGN KEY ("recorded_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT,
        CONSTRAINT "FK_partner_settlement_deposits_canceled_by"
          FOREIGN KEY ("canceled_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT,
        CONSTRAINT "ck_partner_settlement_deposits_method"
          CHECK ("method" IN ('USDT', 'BANK_TRANSFER')),
        CONSTRAINT "ck_partner_settlement_deposits_source"
          CHECK ("source" IN ('MANUAL', 'BANK_API', 'CHAIN_API')),
        CONSTRAINT "ck_partner_settlement_deposits_status"
          CHECK ("status" IN ('CONFIRMED', 'CANCELED')),
        CONSTRAINT "ck_partner_settlement_deposits_network"
          CHECK ("network" IS NULL OR "network" IN ('TRON_TRC20', 'ETHEREUM_ERC20', 'BSC_BEP20', 'POLYGON')),
        CONSTRAINT "ck_partner_settlement_deposits_method_fields"
          CHECK (
            (
              "method" = 'USDT'
              AND "network" IS NOT NULL AND "tx_hash" IS NOT NULL AND "event_index" >= 0
              AND "asset_amount" > 0 AND "exchange_rate" > 0
              AND "from_address" IS NOT NULL AND "to_address" IS NOT NULL
              AND "depositor_name" IS NULL AND "bank_transaction_id" IS NULL
            )
            OR (
              "method" = 'BANK_TRANSFER'
              AND "depositor_name" IS NOT NULL
              AND "network" IS NULL AND "tx_hash" IS NULL AND "event_index" IS NULL
              AND "asset_amount" IS NULL AND "exchange_rate" IS NULL
              AND "from_address" IS NULL AND "to_address" IS NULL
            )
          ),
        CONSTRAINT "ck_partner_settlement_deposits_amounts"
          CHECK (
            "krw_amount" > 0 AND "allocated_krw_amount" >= 0 AND "refunded_krw_amount" >= 0
            AND "allocated_krw_amount" + "refunded_krw_amount" <= "krw_amount"
          )
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX "ux_partner_settlement_deposits_number"
        ON "partner_settlement_deposits" ("deposit_number")
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX "ux_partner_settlement_deposits_idempotency"
        ON "partner_settlement_deposits" ("idempotency_key")
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX "ux_partner_settlement_deposits_chain_transfer"
        ON "partner_settlement_deposits" ("network", lower("tx_hash"), "event_index")
        WHERE "method" = 'USDT' AND "status" <> 'CANCELED'
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX "ux_partner_settlement_deposits_bank_tx"
        ON "partner_settlement_deposits" ("partner_id", "bank_transaction_id")
        WHERE "bank_transaction_id" IS NOT NULL AND "status" <> 'CANCELED'
    `);
    await queryRunner.query(`
      CREATE INDEX "ix_partner_settlement_deposits_partner_deposited"
        ON "partner_settlement_deposits" ("partner_id", "deposited_at" DESC)
    `);

    await queryRunner.query(`
      CREATE TABLE "partner_settlement_deposit_files" (
        "id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        "deposit_id" UUID NOT NULL,
        "url" VARCHAR(500) NOT NULL,
        "mime_type" VARCHAR(100) NOT NULL,
        "original_name" VARCHAR(255) NOT NULL,
        "size_bytes" INTEGER NOT NULL,
        "uploaded_by_user_id" UUID NOT NULL,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "FK_partner_settlement_deposit_files_deposit"
          FOREIGN KEY ("deposit_id") REFERENCES "partner_settlement_deposits"("id") ON DELETE RESTRICT,
        CONSTRAINT "FK_partner_settlement_deposit_files_uploaded_by"
          FOREIGN KEY ("uploaded_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT
      )
    `);
    await queryRunner.query(`
      CREATE INDEX "ix_partner_settlement_deposit_files_deposit"
        ON "partner_settlement_deposit_files" ("deposit_id")
    `);

    await queryRunner.query(`
      CREATE TABLE "partner_settlement_allocations" (
        "id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        "partner_id" UUID NOT NULL,
        "deposit_id" UUID NOT NULL,
        "statement_id" UUID NOT NULL,
        "krw_amount" BIGINT NOT NULL,
        "status" VARCHAR(20) NOT NULL,
        "created_by_user_id" UUID NOT NULL,
        "canceled_at" TIMESTAMPTZ,
        "canceled_by_user_id" UUID,
        "cancel_reason" TEXT,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "FK_partner_settlement_allocations_partner"
          FOREIGN KEY ("partner_id") REFERENCES "partners"("id") ON DELETE RESTRICT,
        CONSTRAINT "FK_partner_settlement_allocations_deposit"
          FOREIGN KEY ("deposit_id") REFERENCES "partner_settlement_deposits"("id") ON DELETE RESTRICT,
        CONSTRAINT "FK_partner_settlement_allocations_statement"
          FOREIGN KEY ("statement_id") REFERENCES "partner_settlement_statements"("id") ON DELETE RESTRICT,
        CONSTRAINT "FK_partner_settlement_allocations_created_by"
          FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT,
        CONSTRAINT "FK_partner_settlement_allocations_canceled_by"
          FOREIGN KEY ("canceled_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT,
        CONSTRAINT "ck_partner_settlement_allocations_status"
          CHECK ("status" IN ('ACTIVE', 'CANCELED')),
        CONSTRAINT "ck_partner_settlement_allocations_amount"
          CHECK ("krw_amount" > 0)
      )
    `);
    await queryRunner.query(`
      CREATE INDEX "ix_partner_settlement_allocations_deposit"
        ON "partner_settlement_allocations" ("deposit_id")
    `);
    await queryRunner.query(`
      CREATE INDEX "ix_partner_settlement_allocations_statement"
        ON "partner_settlement_allocations" ("statement_id")
    `);

    await queryRunner.query(`
      CREATE TABLE "partner_settlement_events" (
        "id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        "partner_id" UUID NOT NULL,
        "entity_type" VARCHAR(20) NOT NULL,
        "entity_id" UUID NOT NULL,
        "action" VARCHAR(40) NOT NULL,
        "from_status" VARCHAR(20),
        "to_status" VARCHAR(20),
        "before_data" JSONB,
        "after_data" JSONB,
        "reason" TEXT,
        "actor_user_id" UUID,
        "ip_address" VARCHAR(64),
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "FK_partner_settlement_events_partner"
          FOREIGN KEY ("partner_id") REFERENCES "partners"("id") ON DELETE RESTRICT,
        CONSTRAINT "FK_partner_settlement_events_actor"
          FOREIGN KEY ("actor_user_id") REFERENCES "users"("id") ON DELETE RESTRICT,
        CONSTRAINT "ck_partner_settlement_events_entity"
          CHECK ("entity_type" IN ('POLICY', 'STATEMENT', 'DEPOSIT', 'ALLOCATION'))
      )
    `);
    await queryRunner.query(`
      CREATE INDEX "ix_partner_settlement_events_entity"
        ON "partner_settlement_events" ("entity_type", "entity_id", "created_at")
    `);
    await queryRunner.query(`
      CREATE INDEX "ix_partner_settlement_events_partner"
        ON "partner_settlement_events" ("partner_id", "created_at")
    `);

    // 기존 수수료 정책의 정산 값 → 업체 정산 정책
    await queryRunner.query(SEED_PARTNER_SETTLEMENT_POLICIES_SQL);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "partner_settlement_events"`);
    await queryRunner.query(
      `DROP TABLE IF EXISTS "partner_settlement_allocations"`,
    );
    await queryRunner.query(
      `DROP TABLE IF EXISTS "partner_settlement_deposit_files"`,
    );
    await queryRunner.query(
      `DROP TABLE IF EXISTS "partner_settlement_deposits"`,
    );
    await queryRunner.query(
      `DROP TABLE IF EXISTS "partner_settlement_statement_items"`,
    );
    await queryRunner.query(
      `DROP TABLE IF EXISTS "partner_settlement_statements"`,
    );
    await queryRunner.query(
      `DROP TABLE IF EXISTS "partner_settlement_policies"`,
    );
  }
}
