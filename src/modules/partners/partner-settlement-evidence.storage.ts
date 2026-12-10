import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { writeAssetFile } from '../../common/utils/asset-file.util';
import { resolveAssetRootPath } from '../../common/utils/asset-root-path.util';
import {
  SETTLEMENT_EVIDENCE_EXTENSIONS,
  SETTLEMENT_EVIDENCE_MAX_BYTES,
} from './domain/constants/partner-settlement.constants';
import { PartnerDomainException } from './exceptions/partner.exceptions';

export type StoredSettlementEvidence = {
  url: string;
  mimeType: string;
  originalName: string;
  sizeBytes: number;
};

/** 입금 증빙 파일 저장 — 분쟁 증빙과 같은 공유 자산 루트(`assets/settlements/<입금 id>/`) */
@Injectable()
export class PartnerSettlementEvidenceStorage {
  constructor(private readonly configService: ConfigService) {}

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
    const { url, filename } = await writeAssetFile(
      resolveAssetRootPath(this.configService.get<string>('ASSET_ROOT_PATH')),
      ['settlements', depositId],
      SETTLEMENT_EVIDENCE_EXTENSIONS[file.mimetype],
      file.buffer,
    );
    return {
      url,
      mimeType: file.mimetype,
      originalName: (file.originalname || filename).slice(0, 255),
      sizeBytes: file.size,
    };
  }
}
