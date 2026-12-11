import { existsSync } from 'fs';
import { resolve } from 'path';

import { config as loadEnv } from 'dotenv';
import { DataSource } from 'typeorm';

import { TYPEORM_ENTITIES } from './typeorm-entities';

/** Nest ConfigModule과 동일: `.env.local` 우선, 이어서 `.env` */
for (const file of ['.env.local', '.env']) {
  const envPath = resolve(process.cwd(), file);
  if (existsSync(envPath)) {
    loadEnv({ path: envPath, override: false });
  }
}

export default new DataSource({
  type: 'postgres',
  host: process.env.DATABASE_HOST,
  port: Number(process.env.DATABASE_PORT ?? 5432),
  username: process.env.DATABASE_USERNAME,
  password: process.env.DATABASE_PASSWORD ?? '',
  database: process.env.DATABASE_NAME,
  entities: TYPEORM_ENTITIES,
  migrations: ['src/database/migrations/*.ts'],
  // CLI(migration:run·generate)도 synchronize 없이 마이그레이션만 다룬다
  synchronize: false,
  logging: process.env.NODE_ENV !== 'production',
});
