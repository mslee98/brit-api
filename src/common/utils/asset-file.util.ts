import { randomUUID } from 'crypto';
import { mkdir, writeFile } from 'fs/promises';
import { join } from 'path';

/**
 * 업로드 파일을 공유 정적 자산 루트(`<assetRoot>/assets/<segments>/<uuid><ext>`)에 쓴다.
 * 검증(형식·크기)은 도메인 쪽에서 먼저 한다. 반환값은 `/assets/...` 공개 경로.
 */
export async function writeAssetFile(
  assetRoot: string,
  segments: string[],
  extension: string,
  buffer: Buffer,
): Promise<{ url: string; filename: string }> {
  const filename = `${randomUUID()}${extension}`;
  const dir = join(assetRoot, 'assets', ...segments);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, filename), buffer);
  return { url: `/assets/${[...segments, filename].join('/')}`, filename };
}
