import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * partner_clients.webhook_enabled_at — Webhook URL을 켠(null → URL) 시각.
 * Event Scanner 백필은 이 시각 이후 이벤트만 채운다. URL을 늦게 등록했을 때 과거 이벤트가 한꺼번에 나가지 않게 한다.
 * 기존 행은 정확한 등록 시각을 모르므로 Client 생성 시각으로 채운다 (지금까지의 백필 범위와 같음).
 */
export class AddPartnerClientWebhookEnabledAt1753680000000
  implements MigrationInterface
{
  name = 'AddPartnerClientWebhookEnabledAt1753680000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "partner_clients" ADD COLUMN IF NOT EXISTS "webhook_enabled_at" TIMESTAMPTZ NULL`,
    );
    await queryRunner.query(
      `UPDATE "partner_clients" SET "webhook_enabled_at" = "created_at" WHERE "webhook_url" IS NOT NULL AND "webhook_enabled_at" IS NULL`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "partner_clients" DROP COLUMN IF EXISTS "webhook_enabled_at"`,
    );
  }
}
