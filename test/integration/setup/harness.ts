import { DataSource } from 'typeorm';

import { truncateIntegrationTables } from './cleanup';
import { createIntegrationDataSource } from './create-data-source';
import { loadIntegrationEnv } from './env';
import { runIntegrationMigrations } from './migrate';
import {
  createPartnerIntModule,
  PartnerIntModule,
} from './partner-int-module';

let sharedDs: DataSource | null = null;
let migrated = false;

export async function getSharedIntegrationDataSource(): Promise<DataSource> {
  loadIntegrationEnv();
  if (sharedDs?.isInitialized) {
    return sharedDs;
  }
  sharedDs = createIntegrationDataSource({ poolMax: 8 });
  await sharedDs.initialize();
  if (!migrated) {
    await runIntegrationMigrations(sharedDs);
    migrated = true;
  }
  return sharedDs;
}

export async function destroySharedIntegrationDataSource(): Promise<void> {
  if (sharedDs?.isInitialized) {
    await sharedDs.destroy();
  }
  sharedDs = null;
  migrated = false;
}

export async function resetIntegrationDb(): Promise<DataSource> {
  const ds = await getSharedIntegrationDataSource();
  await truncateIntegrationTables(ds);
  return ds;
}

export async function withPartnerIntModule(
  fn: (ctx: { ds: DataSource } & PartnerIntModule) => Promise<void>,
): Promise<void> {
  const ds = await resetIntegrationDb();
  const partner = await createPartnerIntModule(ds);
  try {
    await fn({ ds, ...partner });
  } finally {
    await partner.module.close();
  }
}
