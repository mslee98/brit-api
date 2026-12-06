import { DataSource } from 'typeorm';

const JOB_FN = 'brit_int_fail_job_insert';
const JOB_TRIGGER = 'brit_int_fail_on_partner_exchange_jobs_insert';

const COIN_LEDGER_FN = 'brit_int_fail_coin_ledger_insert';
const COIN_LEDGER_TRIGGER = 'brit_int_fail_on_coin_ledger_entries_insert';

/** Int DB 전용: partner_exchange_jobs INSERT 시 RAISE (프로덕션 코드 분기 금지) */
export async function installJobInsertFailureTrigger(
  ds: DataSource,
): Promise<void> {
  await ds.query(`
    CREATE OR REPLACE FUNCTION ${JOB_FN}() RETURNS trigger AS $$
    BEGIN
      RAISE EXCEPTION 'brit_int_injected_job_failure'
        USING ERRCODE = 'P0001';
    END;
    $$ LANGUAGE plpgsql;
  `);
  await ds.query(`DROP TRIGGER IF EXISTS ${JOB_TRIGGER} ON partner_exchange_jobs`);
  await ds.query(`
    CREATE TRIGGER ${JOB_TRIGGER}
    BEFORE INSERT ON partner_exchange_jobs
    FOR EACH ROW EXECUTE FUNCTION ${JOB_FN}();
  `);
}

export async function dropJobInsertFailureTrigger(ds: DataSource): Promise<void> {
  await ds.query(`DROP TRIGGER IF EXISTS ${JOB_TRIGGER} ON partner_exchange_jobs`);
  await ds.query(`DROP FUNCTION IF EXISTS ${JOB_FN}()`);
}

/**
 * TQ-2: settle 중 MS coin_ledger_entries INSERT 시 RAISE.
 * REDEEM은 creditSellable, CHARGE는 consumeLockedNonSellable 단계에서 터진다.
 */
export async function installCoinLedgerInsertFailureTrigger(
  ds: DataSource,
): Promise<void> {
  await ds.query(`
    CREATE OR REPLACE FUNCTION ${COIN_LEDGER_FN}() RETURNS trigger AS $$
    BEGIN
      RAISE EXCEPTION 'brit_int_injected_settle_failure'
        USING ERRCODE = 'P0001';
    END;
    $$ LANGUAGE plpgsql;
  `);
  await ds.query(
    `DROP TRIGGER IF EXISTS ${COIN_LEDGER_TRIGGER} ON coin_ledger_entries`,
  );
  await ds.query(`
    CREATE TRIGGER ${COIN_LEDGER_TRIGGER}
    BEFORE INSERT ON coin_ledger_entries
    FOR EACH ROW EXECUTE FUNCTION ${COIN_LEDGER_FN}();
  `);
}

export async function dropCoinLedgerInsertFailureTrigger(
  ds: DataSource,
): Promise<void> {
  await ds.query(
    `DROP TRIGGER IF EXISTS ${COIN_LEDGER_TRIGGER} ON coin_ledger_entries`,
  );
  await ds.query(`DROP FUNCTION IF EXISTS ${COIN_LEDGER_FN}()`);
}
