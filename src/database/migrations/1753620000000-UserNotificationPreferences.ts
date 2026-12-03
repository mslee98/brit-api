import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * NT-11 — 계정 Web Push preference.
 */
export class UserNotificationPreferences1753620000000
  implements MigrationInterface
{
  name = 'UserNotificationPreferences1753620000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "user_notification_preferences" (
        "user_id" uuid NOT NULL,
        "trade_push" boolean NOT NULL DEFAULT true,
        "dispute_push" boolean NOT NULL DEFAULT true,
        "registration_push" boolean NOT NULL DEFAULT true,
        "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "pk_user_notification_preferences" PRIMARY KEY ("user_id"),
        CONSTRAINT "fk_user_notification_preferences_user"
          FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE
      )
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP TABLE IF EXISTS "user_notification_preferences"
    `);
  }
}
