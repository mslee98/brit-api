import { randomUUID } from 'crypto';
import { mkdir, unlink, writeFile } from 'fs/promises';
import { join, relative, resolve, sep } from 'path';

/**
 * 업로드 파일을 자산 루트 아래(`<assetRoot>/<segments>/<uuid><ext>`)에 쓴다.
 * 검증(형식·크기)은 도메인 쪽에서 먼저 한다. 반환값 `storageKey`는 자산 루트 기준 상대 경로다.
 * - 공개: 첫 segment가 `assets` → `/assets`로 정적 서빙된다.
 * - 비공개: 첫 segment가 `private` → 정적 서빙 밖. 인증 API로만 내려준다.
 */
export async function writeStorageFile(
  assetRoot: string,
  segments: string[],
  extension: string,
  buffer: Buffer,
): Promise<{ storageKey: string; filename: string }> {
  const filename = `${randomUUID()}${extension}`;
  const dir = join(assetRoot, ...segments);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, filename), buffer);
  return { storageKey: [...segments, filename].join('/'), filename };
}

/** 공개 자산(`<assetRoot>/assets/<segments>/…`)에 쓰고 `/assets/...` 공개 경로를 돌려준다 */
export async function writeAssetFile(
  assetRoot: string,
  segments: string[],
  extension: string,
  buffer: Buffer,
): Promise<{ url: string; filename: string }> {
  const { storageKey, filename } = await writeStorageFile(
    assetRoot,
    ['assets', ...segments],
    extension,
    buffer,
  );
  return { url: `/${storageKey}`, filename };
}

/**
 * `storageKey`의 절대 경로. 자산 루트 밖(`..`·절대 경로)을 가리키면 null —
 * DB 값이 바뀌어도 루트 밖 파일을 읽지 못하게 한다.
 */
export function resolveStoragePath(
  assetRoot: string,
  storageKey: string,
): string | null {
  const root = resolve(assetRoot);
  const target = resolve(root, storageKey);
  const fromRoot = relative(root, target);
  if (!fromRoot || fromRoot.startsWith('..') || fromRoot.startsWith(sep)) {
    return null;
  }
  return target;
}

/** 쓰다 만 파일 정리 — 없으면 조용히 넘어간다 */
export async function removeStorageFile(
  assetRoot: string,
  storageKey: string,
): Promise<void> {
  const target = resolveStoragePath(assetRoot, storageKey);
  if (!target) {
    return;
  }
  try {
    await unlink(target);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw error;
    }
  }
}

/**
 * 내려받는 파일의 `Content-Disposition: inline` 값.
 * RFC 5987 `filename*`는 `'()*`도 퍼센트 인코딩해야 하는데 `encodeURIComponent`는 남겨서 따로 바꾼다.
 */
export function inlineContentDisposition(filename: string): string {
  const encoded = encodeURIComponent(filename).replace(
    /['()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `inline; filename*=UTF-8''${encoded}`;
}
