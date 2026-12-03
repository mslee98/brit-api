import { DataSource } from 'typeorm';

import { assertIntegrationDatabaseName } from './env';

/** uuid_generate_v4 / gen_random_uuid — 일부 마이그레이션이 의존 */
async function ensureExtensions(ds: DataSource): Promise<void> {
  await ds.query(`CREATE EXTENSION IF NOT EXISTS "uuid-ossp"`);
  await ds.query(`CREATE EXTENSION IF NOT EXISTS "pgcrypto"`);
}

export async function runIntegrationMigrations(ds: DataSource): Promise<void> {
  assertIntegrationDatabaseName(ds.options.database as string);
  await ensureExtensions(ds);
  await ds.runMigrations({ transaction: 'each' });
}
