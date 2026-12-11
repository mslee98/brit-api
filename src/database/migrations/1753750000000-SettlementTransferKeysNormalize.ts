import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * AD-7 B 후속 — 송금 중복 키를 엔티티로도 표현할 수 있게 맞춘다.
 *
 * 앱은 `synchronize: true`라 엔티티에 없는 인덱스를 기동 때 지운다. 체인 Transfer 인덱스가
 * `lower("tx_hash")` 식 인덱스라 엔티티로 선언할 수 없었으므로, 저장 값을 정규화하고
 * 일반 컬럼 인덱스로 바꾼다 (서비스는 이미 소문자·`0x` 없이 저장한다).
 * 은행 거래번호도 공백 제거·대문자로 맞춘다. 정규화 뒤 겹치는 값이 있으면 인덱스 생성이 실패한다 —
 * 그때는 중복 입금을 먼저 정리해야 한다.
 */
export class SettlementTransferKeysNormalize1753750000000 implements MigrationInterface {
  name = 'SettlementTransferKeysNormalize1753750000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX "ux_partner_settlement_deposits_chain_transfer"`,
    );
    await queryRunner.query(`
      UPDATE "partner_settlement_deposits"
         SET "tx_hash" = regexp_replace(lower(btrim("tx_hash")), '^0x', '')
       WHERE "tx_hash" IS NOT NULL
    `);
    await queryRunner.query(`
      UPDATE "partner_settlement_deposits"
         SET "bank_transaction_id" = upper(regexp_replace("bank_transaction_id", '\\s', '', 'g'))
       WHERE "bank_transaction_id" IS NOT NULL
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX "ux_partner_settlement_deposits_chain_transfer"
        ON "partner_settlement_deposits" ("network", "tx_hash", "event_index")
        WHERE "method" = 'USDT' AND "status" <> 'CANCELED'
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX "ux_partner_settlement_deposits_chain_transfer"`,
    );
    await queryRunner.query(`
      CREATE UNIQUE INDEX "ux_partner_settlement_deposits_chain_transfer"
        ON "partner_settlement_deposits" ("network", lower("tx_hash"), "event_index")
        WHERE "method" = 'USDT' AND "status" <> 'CANCELED'
    `);
  }
}
