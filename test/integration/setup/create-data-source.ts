import { DataSource } from 'typeorm';

import { TYPEORM_ENTITIES } from '../../../src/database/typeorm-entities';
import { assertIntegrationDatabaseName, loadIntegrationEnv } from './env';

export type CreateIntegrationDataSourceOptions = {
  /** 기본 5. 동시 TX 테스트는 ≥2 필요 */
  poolMax?: number;
};

/** synchronize:false · migration만. 개발 DataSource와 설정 분리. */
export function createIntegrationDataSource(
  options: CreateIntegrationDataSourceOptions = {},
): DataSource {
  loadIntegrationEnv();
  assertIntegrationDatabaseName();

  return new DataSource({
    type: 'postgres',
    host: process.env.DATABASE_HOST,
    port: Number(process.env.DATABASE_PORT ?? 5433),
    username: process.env.DATABASE_USERNAME,
    password: process.env.DATABASE_PASSWORD ?? '',
    database: process.env.DATABASE_NAME,
    entities: TYPEORM_ENTITIES,
    migrations: ['src/database/migrations/*.ts'],
    synchronize: false,
    logging: false,
    extra: {
      max: options.poolMax ?? 5,
    },
  });
}
