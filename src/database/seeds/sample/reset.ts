import { rm } from 'fs/promises';
import { resolve, sep } from 'path';

import type { DataSource } from 'typeorm';

import { resolveAssetRootPath } from '../../../common/utils/asset-root-path.util';

/** 비우지 않는 테이블 — 마이그레이션 기록과 은행 마스터 */
const KEPT_TABLES = ['migrations', 'banks'];

/**
 * 마이그레이션·은행만 남기고 모든 데이터를 비운다.
 * `matching_policies`는 users FK 때문에 CASCADE로 같이 비워져서, 지우기 전 행을 그대로 다시 넣는다.
 */
export async function resetSampleDatabase(
  dataSource: DataSource,
): Promise<void> {
  const policies: Array<{ row: Record<string, unknown> }> =
    await dataSource.query(
      `SELECT to_jsonb(p) AS row FROM matching_policies p WHERE p.is_active`,
    );
  const tables: Array<{ tablename: string }> = await dataSource.query(
    `SELECT tablename FROM pg_tables
      WHERE schemaname = 'public' AND NOT (tablename = ANY($1))`,
    [KEPT_TABLES],
  );

  await dataSource.transaction(async (manager) => {
    await manager.query(
      `TRUNCATE ${tables
        .map(({ tablename }) => `"${tablename}"`)
        .join(', ')} RESTART IDENTITY CASCADE`,
    );
    for (const { row } of policies) {
      await manager.query(
        `INSERT INTO matching_policies
         SELECT * FROM jsonb_populate_record(NULL::matching_policies, $1::jsonb)`,
        [{ ...row, created_by_user_id: null }],
      );
    }
  });
}

/** 분쟁·정산 증빙 파일을 지운다. 자산 루트 안쪽 하위 폴더만 */
export async function removeSampleFiles(): Promise<void> {
  const root = resolveAssetRootPath(process.env.ASSET_ROOT_PATH);
  for (const folder of [
    ['assets', 'disputes'],
    ['private', 'settlements'],
  ]) {
    const target = resolve(root, ...folder);
    if (!target.startsWith(root + sep)) {
      throw new Error(`자산 루트 밖 경로는 지우지 않아요: ${target}`);
    }
    await rm(target, { recursive: true, force: true });
  }
}
