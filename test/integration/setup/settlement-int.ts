import type { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';

import { AuditLogService } from '../../../src/modules/admins/audit-log.service';
import { AuditLogEntity } from '../../../src/modules/admins/infrastructure/entities/audit-log.entity';
import { PartnerExchangeStatus } from '../../../src/modules/partners/domain/enums/partner-exchange-status.enum';
import { PartnerExchangeType } from '../../../src/modules/partners/domain/enums/partner-exchange-type.enum';
import { PartnerFeeTarget } from '../../../src/modules/partners/domain/enums/partner-fee-target.enum';
import { PartnerSettlementDepositMethod } from '../../../src/modules/partners/domain/enums/partner-settlement-deposit-method.enum';
import { UsdtNetwork } from '../../../src/modules/partners/domain/enums/usdt-network.enum';
import type { RecordPartnerSettlementDepositDto } from '../../../src/modules/partners/dto/partner-settlement-request.dto';
import { PartnerExchangeEntity } from '../../../src/modules/partners/infrastructure/entities/partner-exchange.entity';
import { PartnerFeePolicyEntity } from '../../../src/modules/partners/infrastructure/entities/partner-fee-policy.entity';
import { PartnerSettlementDepositEntity } from '../../../src/modules/partners/infrastructure/entities/partner-settlement-deposit.entity';
import { PartnerSettlementPolicyEntity } from '../../../src/modules/partners/infrastructure/entities/partner-settlement-policy.entity';
import { PartnerSettlementStatementEntity } from '../../../src/modules/partners/infrastructure/entities/partner-settlement-statement.entity';
import { PartnerEntity } from '../../../src/modules/partners/infrastructure/entities/partner.entity';
import { PartnerSettlementDepositsService } from '../../../src/modules/partners/partner-settlement-deposits.service';
import { PartnerSettlementEvidenceStorage } from '../../../src/modules/partners/partner-settlement-evidence.storage';
import {
  ensureCurrentSettlementPolicy,
  PartnerSettlementPoliciesService,
} from '../../../src/modules/partners/partner-settlement-policies.service';
import { PartnerSettlementStatementsService } from '../../../src/modules/partners/partner-settlement-statements.service';
import { UserEntity } from '../../../src/modules/users/infrastructure/entities/user.entity';
import {
  seedDashboardAccrual,
  seedDashboardExchange,
  seedDashboardPolicy,
} from './dashboard-fixtures';
import type { RedeemFixture } from './fixtures';

export type SettlementServices = {
  policies: PartnerSettlementPoliciesService;
  statements: PartnerSettlementStatementsService;
  deposits: PartnerSettlementDepositsService;
};

/** AD-7 B 서비스를 실제 DataSource로 만든다 (Nest 모듈·스케줄러 없이).
 * `assetRoot`를 주면 증빙 저장소를 그 루트로 실제로 만든다 (없으면 증빙 API는 쓰지 않는 테스트용). */
export function createSettlementServices(
  ds: DataSource,
  assetRoot?: string,
): SettlementServices & { evidenceStorage: PartnerSettlementEvidenceStorage } {
  const auditLogService = new AuditLogService(
    ds.getRepository(AuditLogEntity),
    ds.getRepository(UserEntity),
  );
  const partnerRepository = ds.getRepository(PartnerEntity);
  const policies = new PartnerSettlementPoliciesService(
    partnerRepository,
    ds.getRepository(PartnerSettlementPolicyEntity),
    auditLogService,
    ds,
  );
  const statements = new PartnerSettlementStatementsService(
    partnerRepository,
    ds.getRepository(PartnerSettlementStatementEntity),
    auditLogService,
    ds,
  );
  const evidenceStorage = assetRoot
    ? new PartnerSettlementEvidenceStorage({
        get: () => assetRoot,
      } as unknown as ConfigService)
    : ({} as PartnerSettlementEvidenceStorage);
  const deposits = new PartnerSettlementDepositsService(
    partnerRepository,
    ds.getRepository(PartnerSettlementDepositEntity),
    statements,
    evidenceStorage,
    auditLogService,
    ds,
  );
  return { policies, statements, deposits, evidenceStorage };
}

export async function seedFeePolicy(
  ds: DataSource,
  fixture: RedeemFixture,
): Promise<PartnerFeePolicyEntity> {
  return seedDashboardPolicy(ds, fixture, {
    feeTarget: PartnerFeeTarget.ALL,
    feeRateBps: 100,
    effectiveFrom: '2026-01-01T00:00:00.000Z',
  });
}

/** 완료된 전환 + 수수료 발생(ACCRUED). 발생 시각 = 완료 시각 */
export async function seedAccrualAt(
  ds: DataSource,
  fixture: RedeemFixture,
  policy: PartnerFeePolicyEntity,
  at: string,
  fee: string,
): Promise<PartnerExchangeEntity> {
  const exchange = await seedDashboardExchange(ds, fixture, {
    type: PartnerExchangeType.CHARGE,
    amount: '100000',
    status: PartnerExchangeStatus.COMPLETED,
    at: new Date(at),
  });
  await seedDashboardAccrual(ds, exchange, policy, fee);
  return exchange;
}

/** USDT 입금 요청 기본값 (원화 = 수량 × 1400) */
export function usdtDeposit(
  overrides: Partial<RecordPartnerSettlementDepositDto> = {},
): RecordPartnerSettlementDepositDto {
  return {
    method: PartnerSettlementDepositMethod.USDT,
    depositedAt: '2026-12-11T01:00:00.000Z',
    network: UsdtNetwork.TRON_TRC20,
    txHash: 'a'.repeat(64),
    eventIndex: 0,
    assetAmount: '1',
    exchangeRate: '1400',
    fromAddress: 'TFromAddress000000000000000000001',
    toAddress: 'TBritWallet00000000000000000000001',
    ...overrides,
  };
}

/** 계좌이체 입금 요청 */
export function bankDeposit(
  krwAmount: string,
  overrides: Partial<RecordPartnerSettlementDepositDto> = {},
): RecordPartnerSettlementDepositDto {
  return {
    method: PartnerSettlementDepositMethod.BANK_TRANSFER,
    depositedAt: '2026-12-11T01:00:00.000Z',
    depositorName: '에이샵',
    krwAmount,
    ...overrides,
  };
}

export async function accrualStatuses(
  ds: DataSource,
  exchangeIds: string[],
): Promise<string[]> {
  const rows: Array<{ partner_exchange_id: string; status: string }> =
    await ds.query(
      `SELECT partner_exchange_id, status FROM partner_fee_accruals WHERE partner_exchange_id = ANY($1::uuid[])`,
      [exchangeIds],
    );
  const byId = new Map(
    rows.map((row) => [row.partner_exchange_id, row.status]),
  );
  return exchangeIds.map((id) => byId.get(id) ?? 'MISSING');
}

/**
 * 정산 적용 시각(첫 정산 정책 생성 시각)을 정한다. 스케줄러는 이 시각 직전 경계까지를 최초 정산으로 묶으므로,
 * 시드 수수료보다 앞서 두면 최초 정산 없이 정기 정산만 만든다.
 */
export async function startSettlementAt(
  ds: DataSource,
  partnerId: string,
  at: string,
): Promise<void> {
  await ds.transaction((manager) =>
    ensureCurrentSettlementPolicy(manager, partnerId),
  );
  await ds.query(
    `UPDATE partner_settlement_policies SET created_at = $2 WHERE partner_id = $1`,
    [partnerId, at],
  );
}

/** multer가 넘겨주는 메모리 업로드 파일 */
export function uploadFile(
  originalname: string,
  content: string,
  mimetype = 'application/pdf',
): Express.Multer.File {
  const buffer = Buffer.from(content);
  return {
    fieldname: 'files',
    originalname,
    encoding: '7bit',
    mimetype,
    size: buffer.length,
    buffer,
  } as Express.Multer.File;
}
