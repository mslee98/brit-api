import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * partner_client_secrets.secret_type 체크 제약에 OPERATIONS_SIGNING_SECRET을 추가한다.
 *
 * B4-2(1753550000000)가 Operations 서명 키를 도입하면서 제약을 넓히지 않아,
 * 마이그레이션으로 만든 DB에서는 서명 키 발급이 체크 위반으로 실패했다.
 * (로컬 DB는 synchronize로 만들어져 제약이 없어 드러나지 않았다.)
 */
export class AllowOperationsSigningSecretType1753690000000 implements MigrationInterface {
  name = 'AllowOperationsSigningSecretType1753690000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "partner_client_secrets"
        DROP CONSTRAINT IF EXISTS "ck_partner_client_secrets_type"
    `);
    await queryRunner.query(`
      ALTER TABLE "partner_client_secrets"
        ADD CONSTRAINT "ck_partner_client_secrets_type"
        CHECK ("secret_type" IN (
          'API_SECRET', 'WEBHOOK_SECRET', 'OPERATIONS_SIGNING_SECRET'
        ))
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "partner_client_secrets"
        DROP CONSTRAINT IF EXISTS "ck_partner_client_secrets_type"
    `);
    await queryRunner.query(`
      ALTER TABLE "partner_client_secrets"
        ADD CONSTRAINT "ck_partner_client_secrets_type"
        CHECK ("secret_type" IN ('API_SECRET', 'WEBHOOK_SECRET'))
    `);
  }
}
