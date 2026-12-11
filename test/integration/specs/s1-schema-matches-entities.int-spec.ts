/**
 * S1: 앱은 synchronize 없이 마이그레이션만으로 스키마를 만든다.
 * 엔티티가 쓰는 테이블·컬럼·enum 값이 마이그레이션 결과에 모두 있어야 한다 — 빠지면 런타임에 INSERT·SELECT가 깨진다.
 * (DB 쪽에만 있는 제약·인덱스는 의도한 것이라 보지 않는다.)
 */
import { DataSource } from 'typeorm';

import {
  destroySharedIntegrationDataSource,
  getSharedIntegrationDataSource,
} from '../setup/harness';

type DbColumn = { table_name: string; column_name: string; udt_name: string };

describe('S1 마이그레이션 스키마 = 엔티티', () => {
  let ds: DataSource;
  let columns: Map<string, DbColumn>;

  beforeAll(async () => {
    ds = await getSharedIntegrationDataSource();
    const rows: DbColumn[] = await ds.query(
      `SELECT table_name, column_name, udt_name
         FROM information_schema.columns
        WHERE table_schema = 'public'`,
    );
    columns = new Map(
      rows.map((row) => [`${row.table_name}.${row.column_name}`, row]),
    );
  });

  afterAll(async () => {
    await destroySharedIntegrationDataSource();
  });

  it('엔티티의 테이블·컬럼이 모두 있다', () => {
    const missing = ds.entityMetadatas.flatMap((metadata) =>
      metadata.columns
        .filter(
          (column) =>
            !columns.has(`${metadata.tableName}.${column.databaseName}`),
        )
        .map((column) => `${metadata.tableName}.${column.databaseName}`),
    );
    expect(missing).toEqual([]);
  });

  it('enum 컬럼의 엔티티 값이 DB enum 타입에 모두 있다', async () => {
    const labels: Array<{ type_name: string; label: string }> = await ds.query(
      `SELECT t.typname AS type_name, e.enumlabel AS label
         FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid`,
    );
    const labelsByType = new Map<string, Set<string>>();
    for (const { type_name, label } of labels) {
      const set = labelsByType.get(type_name) ?? new Set<string>();
      set.add(label);
      labelsByType.set(type_name, set);
    }

    const missing: string[] = [];
    for (const metadata of ds.entityMetadatas) {
      for (const column of metadata.columns) {
        if (column.type !== 'enum' || !column.enum) {
          continue;
        }
        const dbColumn = columns.get(
          `${metadata.tableName}.${column.databaseName}`,
        );
        // varchar + CHECK로 만든 컬럼은 enum 타입이 없다 — CHECK가 따로 막는다
        const dbLabels = dbColumn && labelsByType.get(dbColumn.udt_name);
        if (!dbLabels) {
          continue;
        }
        for (const value of column.enum) {
          if (!dbLabels.has(String(value))) {
            missing.push(
              `${metadata.tableName}.${column.databaseName}=${String(value)}`,
            );
          }
        }
      }
    }
    expect(missing).toEqual([]);
  });
});
