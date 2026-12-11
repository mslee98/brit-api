import { mkdtemp, readFile, rm } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';

import {
  inlineContentDisposition,
  removeStorageFile,
  resolveStoragePath,
  writeStorageFile,
} from './asset-file.util';

describe('asset-file.util', () => {
  let root: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'brit-asset-'));
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('비공개 경로에 쓰고 상대 경로(storageKey)로 다시 찾는다', async () => {
    const { storageKey } = await writeStorageFile(
      root,
      ['private', 'settlements', 'deposit-1'],
      '.pdf',
      Buffer.from('evidence'),
    );
    expect(storageKey).toMatch(/^private\/settlements\/deposit-1\/.+\.pdf$/);
    const path = resolveStoragePath(root, storageKey) as string;
    await expect(readFile(path, 'utf8')).resolves.toBe('evidence');

    await removeStorageFile(root, storageKey);
    await expect(readFile(path)).rejects.toMatchObject({ code: 'ENOENT' });
    // 이미 없는 파일을 다시 지워도 조용히 넘어간다
    await expect(removeStorageFile(root, storageKey)).resolves.toBeUndefined();
  });

  it('자산 루트 밖을 가리키는 경로는 null', () => {
    expect(resolveStoragePath(root, '../etc/passwd')).toBeNull();
    expect(resolveStoragePath(root, '/etc/passwd')).toBeNull();
    expect(resolveStoragePath(root, '')).toBeNull();
    expect(resolveStoragePath(root, 'private/a/../../b.pdf')).toBe(
      join(root, 'b.pdf'),
    );
  });

  it('inlineContentDisposition은 한글과 RFC 5987 예약 문자까지 인코딩한다', () => {
    expect(inlineContentDisposition("입금 내역(1)'*.pdf")).toBe(
      "inline; filename*=UTF-8''%EC%9E%85%EA%B8%88%20%EB%82%B4%EC%97%AD%281%29%27%2A.pdf",
    );
  });
});
