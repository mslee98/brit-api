import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * 입금 신고 철회 알림 타입(`TRADE_PAYMENT_REPORT_WITHDRAWN`)이 엔티티에만 있고 마이그레이션에 빠져 있었다.
 * 지금까지는 synchronize가 enum을 채워 드러나지 않았다 — synchronize를 끄기 전에 보충한다.
 */
export class AddTradePaymentReportWithdrawnEventType1753760000000 implements MigrationInterface {
  name = 'AddTradePaymentReportWithdrawnEventType1753760000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TYPE "notification_event_type"
        ADD VALUE IF NOT EXISTS 'TRADE_PAYMENT_REPORT_WITHDRAWN'
    `);
  }

  public async down(): Promise<void> {
    // Postgres enum 값 제거는 복잡하므로 no-op
  }
}
