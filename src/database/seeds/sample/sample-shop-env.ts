import { existsSync } from 'fs';
import { readdir, readFile, rm, writeFile } from 'fs/promises';
import { join, resolve } from 'path';

import type { SampleContext } from './accounts';

/** brit-api 옆의 샘플 샵 (워크스페이스 기본 배치) */
const SAMPLE_SHOP_DIR = resolve(process.cwd(), '..', 'brit-sample-shop');

/**
 * 샘플 샵 `.env`의 연동 키 4줄만 바꾸고, 없어진 연결을 가리키는 `.data/*.json`을 지운다.
 * 샘플 샵이 없으면 아무것도 하지 않는다. 반환값은 처리 결과 설명.
 */
export async function writeSampleShopEnv(
  secrets: NonNullable<SampleContext['sampleShopSecrets']>,
): Promise<string> {
  if (!existsSync(SAMPLE_SHOP_DIR)) {
    return `샘플 샵 폴더가 없어 건너뛰었어요 (${SAMPLE_SHOP_DIR})`;
  }
  const envPath = join(SAMPLE_SHOP_DIR, '.env');
  const examplePath = join(SAMPLE_SHOP_DIR, '.env.example');
  let content = existsSync(envPath)
    ? await readFile(envPath, 'utf8')
    : existsSync(examplePath)
      ? await readFile(examplePath, 'utf8')
      : '';

  const values: Record<string, string> = {
    BRIT_PARTNER_CLIENT_ID: secrets.clientId,
    BRIT_PARTNER_API_SECRET: secrets.apiSecret,
    BRIT_OPERATIONS_SIGNING_SECRET: secrets.operationsSigningSecret,
    BRIT_WEBHOOK_SECRET: secrets.webhookSecret,
  };
  for (const [key, value] of Object.entries(values)) {
    const line = `${key}=${value}`;
    const pattern = new RegExp(`^${key}=.*$`, 'm');
    content = pattern.test(content)
      ? content.replace(pattern, line)
      : `${content.replace(/\n?$/, '\n')}${line}\n`;
  }
  await writeFile(envPath, content, 'utf8');

  const dataDir = join(SAMPLE_SHOP_DIR, '.data');
  let removed = 0;
  if (existsSync(dataDir)) {
    for (const name of await readdir(dataDir)) {
      if (name.endsWith('.json')) {
        await rm(join(dataDir, name));
        removed += 1;
      }
    }
  }
  return `샘플 샵 .env 연동 키 4줄 갱신 · .data JSON ${removed}개 삭제 — 샘플 샵을 다시 시작해 주세요`;
}
