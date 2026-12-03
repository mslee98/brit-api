import { existsSync } from 'fs';
import { resolve } from 'path';

import { config as loadEnv } from 'dotenv';

const SAFE_DB_NAME = /(_int|test)/i;

/**
 * Integration env만 로드. 개발 `.env` / `.env.local`은 덮어쓰지 않음
 * (DATABASE_* 가 int 전용인지 assertIntegrationDatabaseName 로 검증).
 */
export function loadIntegrationEnv(): void {
  const path = resolve(process.cwd(), '.env.integration');
  if (!existsSync(path)) {
    throw new Error(
      'Missing .env.integration — copy from .env.integration.example and start docker-compose.test.yml',
    );
  }
  loadEnv({ path, override: true });
}

export function assertIntegrationDatabaseName(
  databaseName = process.env.DATABASE_NAME,
): void {
  if (!databaseName || !SAFE_DB_NAME.test(databaseName)) {
    throw new Error(
      `Refusing Integration against database "${databaseName ?? ''}". ` +
        'DATABASE_NAME must contain "_int" or "test".',
    );
  }
  if (databaseName === 'brit') {
    throw new Error('Refusing Integration against development database "brit".');
  }
}
