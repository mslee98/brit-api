import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * API-CS: 일반 CS 상담 세션·메시지 (분쟁 테이블과 분리).
 */
export class CreateSupportConversations1753660000000
  implements MigrationInterface
{
  name = 'CreateSupportConversations1753660000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DO $$ BEGIN
        CREATE TYPE "support_conversation_status" AS ENUM (
          'OPEN', 'ASSIGNED', 'WAITING_USER', 'WAITING_OPS', 'ESCALATED', 'CLOSED'
        );
      EXCEPTION WHEN duplicate_object THEN null; END $$
    `);
    await queryRunner.query(`
      DO $$ BEGIN
        CREATE TYPE "support_ops_status" AS ENUM (
          'QUEUED', 'IN_PROGRESS', 'WAITING_EXTERNAL', 'ON_HOLD', 'DONE'
        );
      EXCEPTION WHEN duplicate_object THEN null; END $$
    `);
    await queryRunner.query(`
      DO $$ BEGIN
        CREATE TYPE "support_escalated_to" AS ENUM (
          'DISPUTE', 'REVIEW', 'INVESTIGATION', 'RECOVERY'
        );
      EXCEPTION WHEN duplicate_object THEN null; END $$
    `);
    await queryRunner.query(`
      DO $$ BEGIN
        CREATE TYPE "support_message_author_type" AS ENUM (
          'USER', 'ADMIN', 'SYSTEM'
        );
      EXCEPTION WHEN duplicate_object THEN null; END $$
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "support_conversations" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "user_id" uuid NOT NULL,
        "status" "support_conversation_status" NOT NULL,
        "ops_status" "support_ops_status" NOT NULL,
        "topic" character varying(80),
        "leaf_id" character varying(120),
        "trade_id" uuid,
        "source" character varying(80),
        "assignee_admin_id" uuid,
        "escalated_dispute_id" uuid,
        "escalated_to" "support_escalated_to",
        "last_message_at" TIMESTAMPTZ NOT NULL,
        "assigned_at" TIMESTAMPTZ,
        "closed_at" TIMESTAMPTZ,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "pk_support_conversations" PRIMARY KEY ("id"),
        CONSTRAINT "fk_support_conversations_user"
          FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT,
        CONSTRAINT "fk_support_conversations_assignee"
          FOREIGN KEY ("assignee_admin_id") REFERENCES "users"("id") ON DELETE SET NULL
      )
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "ix_support_conversations_user_status"
        ON "support_conversations" ("user_id", "status")
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "ix_support_conversations_assignee_status"
        ON "support_conversations" ("assignee_admin_id", "status")
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "ix_support_conversations_last_message"
        ON "support_conversations" ("last_message_at")
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "support_messages" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "conversation_id" uuid NOT NULL,
        "author_type" "support_message_author_type" NOT NULL,
        "author_id" uuid,
        "body" text NOT NULL,
        "is_internal" boolean NOT NULL DEFAULT false,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "pk_support_messages" PRIMARY KEY ("id"),
        CONSTRAINT "fk_support_messages_conversation"
          FOREIGN KEY ("conversation_id") REFERENCES "support_conversations"("id") ON DELETE RESTRICT,
        CONSTRAINT "fk_support_messages_author"
          FOREIGN KEY ("author_id") REFERENCES "users"("id") ON DELETE SET NULL
      )
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "ix_support_messages_conversation_created"
        ON "support_messages" ("conversation_id", "created_at")
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX IF EXISTS "ix_support_messages_conversation_created"`,
    );
    await queryRunner.query(`DROP TABLE IF EXISTS "support_messages"`);
    await queryRunner.query(
      `DROP INDEX IF EXISTS "ix_support_conversations_last_message"`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS "ix_support_conversations_assignee_status"`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS "ix_support_conversations_user_status"`,
    );
    await queryRunner.query(`DROP TABLE IF EXISTS "support_conversations"`);
    await queryRunner.query(
      `DROP TYPE IF EXISTS "support_message_author_type"`,
    );
    await queryRunner.query(`DROP TYPE IF EXISTS "support_escalated_to"`);
    await queryRunner.query(`DROP TYPE IF EXISTS "support_ops_status"`);
    await queryRunner.query(
      `DROP TYPE IF EXISTS "support_conversation_status"`,
    );
  }
}
