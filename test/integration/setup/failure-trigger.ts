import { DataSource } from 'typeorm';

const FN = 'brit_int_fail_job_insert';
const TRIGGER = 'brit_int_fail_on_partner_exchange_jobs_insert';

/** Int DB 전용: partner_exchange_jobs INSERT 시 RAISE (프로덕션 코드 분기 금지) */
export async function installJobInsertFailureTrigger(
  ds: DataSource,
): Promise<void> {
  await ds.query(`
    CREATE OR REPLACE FUNCTION ${FN}() RETURNS trigger AS $$
    BEGIN
      RAISE EXCEPTION 'brit_int_injected_job_failure'
        USING ERRCODE = 'P0001';
    END;
    $$ LANGUAGE plpgsql;
  `);
  await ds.query(`DROP TRIGGER IF EXISTS ${TRIGGER} ON partner_exchange_jobs`);
  await ds.query(`
    CREATE TRIGGER ${TRIGGER}
    BEFORE INSERT ON partner_exchange_jobs
    FOR EACH ROW EXECUTE FUNCTION ${FN}();
  `);
}

export async function dropJobInsertFailureTrigger(ds: DataSource): Promise<void> {
  await ds.query(`DROP TRIGGER IF EXISTS ${TRIGGER} ON partner_exchange_jobs`);
  await ds.query(`DROP FUNCTION IF EXISTS ${FN}()`);
}
