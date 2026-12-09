import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * 구매 주문 MATCHING 만료 시각. 어드민 대시보드 만료 집계 기준(p0-admin-dashboard.md).
 * 추가 전 만료 행은 만료 뒤 갱신이 없으므로 updated_at으로 채운다.
 */
export class AddBuyOrderExpiredAt1753670000000 implements MigrationInterface {
  name = 'AddBuyOrderExpiredAt1753670000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "buy_orders" ADD COLUMN IF NOT EXISTS "expired_at" TIMESTAMPTZ NULL`,
    );
    await queryRunner.query(
      `UPDATE "buy_orders" SET "expired_at" = "updated_at" WHERE "status" = 'EXPIRED' AND "expired_at" IS NULL`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "buy_orders" DROP COLUMN IF EXISTS "expired_at"`,
    );
  }
}
