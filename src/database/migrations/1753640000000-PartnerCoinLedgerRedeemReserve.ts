import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * B5 hold 원장 타입 — migrate-only DB에서도 REDEEM_RESERVE* INSERT가 통과하도록 CHECK 확장.
 * (개발 DB는 synchronize가 엔티티와 맞추지만, Int 하네스는 synchronize:false.)
 */
export class PartnerCoinLedgerRedeemReserve1753640000000
  implements MigrationInterface
{
  name = 'PartnerCoinLedgerRedeemReserve1753640000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "partner_coin_ledger_entries"
        DROP CONSTRAINT IF EXISTS "ck_partner_coin_ledger_entry_type"
    `);
    await queryRunner.query(`
      ALTER TABLE "partner_coin_ledger_entries"
        ADD CONSTRAINT "ck_partner_coin_ledger_entry_type"
        CHECK ("entry_type" IN (
          'CHARGE_CREDIT',
          'REDEEM_DEBIT',
          'REDEEM_RESERVE',
          'REDEEM_RESERVE_RELEASE',
          'REDEEM_RESERVE_CONSUME',
          'ADMIN_ADJUSTMENT'
        ))
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "partner_coin_ledger_entries"
        DROP CONSTRAINT IF EXISTS "ck_partner_coin_ledger_entry_type"
    `);
    await queryRunner.query(`
      ALTER TABLE "partner_coin_ledger_entries"
        ADD CONSTRAINT "ck_partner_coin_ledger_entry_type"
        CHECK ("entry_type" IN (
          'CHARGE_CREDIT',
          'REDEEM_DEBIT',
          'ADMIN_ADJUSTMENT'
        ))
    `);
  }
}
