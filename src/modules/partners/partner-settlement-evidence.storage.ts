import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createReadStream, type ReadStream } from 'fs';
import { stat } from 'fs/promises';

import {
  removeStorageFile,
  resolveStoragePath,
  writeStorageFile,
} from '../../common/utils/asset-file.util';
import { resolveAssetRootPath } from '../../common/utils/asset-root-path.util';
import {
  SETTLEMENT_EVIDENCE_EXTENSIONS,
  SETTLEMENT_EVIDENCE_MAX_BYTES,
} from './domain/constants/partner-settlement.constants';
import { PartnerDomainException } from './exceptions/partner.exceptions';

export type StoredSettlementEvidence = {
  storageKey: string;
  mimeType: string;
  originalName: string;
  sizeBytes: number;
};

/**
 * 입금 증빙 파일 저장 — 은행 내역이 담길 수 있어 **비공개**(`<자산 루트>/private/settlements/<입금 id>/`).
 * 정적 서빙(`/assets`) 밖이라 관리자 다운로드 API로만 읽는다.
 */
@Injectable()
export class PartnerSettlementEvidenceStorage {
  private readonly logger = new Logger(PartnerSettlementEvidenceStorage.name);

  constructor(private readonly configService: ConfigService) {}

  private get assetRoot(): string {
    return resolveAssetRootPath(
      this.configService.get<string>('ASSET_ROOT_PATH'),
    );
  }

  /** 저장 전에 전부 검사해서, 하나라도 틀리면 아무것도 쓰지 않는다 */
  validate(files: Express.Multer.File[]): void {
    for (const file of files) {
      if (!file?.buffer?.length) {
        throw PartnerDomainException.settlementEvidenceInvalid(
          '빈 파일은 첨부할 수 없어요.',
        );
      }
      if (file.size > SETTLEMENT_EVIDENCE_MAX_BYTES) {
        throw PartnerDomainException.settlementEvidenceInvalid(
          '증빙 파일은 10MB 이하만 첨부할 수 있어요.',
        );
      }
      if (!SETTLEMENT_EVIDENCE_EXTENSIONS[file.mimetype]) {
        throw PartnerDomainException.settlementEvidenceInvalid(
          'jpeg, png, webp 이미지나 PDF만 첨부할 수 있어요.',
        );
      }
    }
  }

  async save(
    depositId: string,
    file: Express.Multer.File,
  ): Promise<StoredSettlementEvidence> {
    const { storageKey, filename } = await writeStorageFile(
      this.assetRoot,
      ['private', 'settlements', depositId],
      SETTLEMENT_EVIDENCE_EXTENSIONS[file.mimetype],
      file.buffer,
    );
    return {
      storageKey,
      mimeType: file.mimetype,
      originalName: (file.originalname || filename).slice(0, 255),
      sizeBytes: file.size,
    };
  }

  /** DB 저장이 실패했을 때 이미 쓴 파일을 지운다. 지우지 못해도 원래 오류를 가리지 않게 로그만 남긴다 */
  async removeQuietly(storageKeys: string[]): Promise<void> {
    for (const storageKey of storageKeys) {
      try {
        await removeStorageFile(this.assetRoot, storageKey);
      } catch (error) {
        this.logger.warn(
          `settlement evidence cleanup failed key=${storageKey}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }
  }

  /** 다운로드용 스트림. 자산 루트 밖을 가리키거나 파일이 없으면 null, 그 밖의 파일 오류는 던진다 */
  async open(
    storageKey: string,
  ): Promise<{ stream: ReadStream; sizeBytes: number } | null> {
    const target = resolveStoragePath(this.assetRoot, storageKey);
    if (!target) {
      return null;
    }
    try {
      const info = await stat(target);
      if (!info.isFile()) {
        return null;
      }
      return { stream: createReadStream(target), sizeBytes: info.size };
    } catch (error) {
      // 없는 파일만 404로 돌리고, 권한·디스크 오류는 그대로 올려 500으로 드러낸다
      const code = (error as NodeJS.ErrnoException)?.code;
      if (code === 'ENOENT' || code === 'ENOTDIR') {
        return null;
      }
      throw error;
    }
  }
}
