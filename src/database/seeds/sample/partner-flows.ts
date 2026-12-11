import type { INestApplicationContext } from '@nestjs/common';
import type { DataSource } from 'typeorm';

import {
  PartnerSettlementEntityType,
  PartnerSettlementEventAction,
} from '../../../modules/partners/domain/enums/partner-settlement-event.enum';
import { FeeRoundingRule } from '../../../modules/partners/domain/enums/fee-rounding-rule.enum';
import { PartnerClientEnvironment } from '../../../modules/partners/domain/enums/partner-client-environment.enum';
import { PartnerClientProcessingModel } from '../../../modules/partners/domain/enums/partner-client-processing-model.enum';
import { PartnerClientScopeCode } from '../../../modules/partners/domain/enums/partner-client-scope-code.enum';
import { PartnerClientType } from '../../../modules/partners/domain/enums/partner-client-type.enum';
import { PartnerExchangeAttemptResult } from '../../../modules/partners/domain/enums/partner-exchange-attempt-result.enum';
import { PartnerExchangeAttemptType } from '../../../modules/partners/domain/enums/partner-exchange-attempt-type.enum';
import { PartnerExchangeJobStatus } from '../../../modules/partners/domain/enums/partner-exchange-job-status.enum';
import { PartnerExchangeJobType } from '../../../modules/partners/domain/enums/partner-exchange-job-type.enum';
import { PartnerExchangeStatus } from '../../../modules/partners/domain/enums/partner-exchange-status.enum';
import { PartnerExchangeType } from '../../../modules/partners/domain/enums/partner-exchange-type.enum';
import { PartnerExternalResultStatus } from '../../../modules/partners/domain/enums/partner-external-result-status.enum';
import { PartnerFeeTarget } from '../../../modules/partners/domain/enums/partner-fee-target.enum';
import { PartnerMemberRole } from '../../../modules/partners/domain/enums/partner-member-role.enum';
import { PartnerSettlementCycle } from '../../../modules/partners/domain/enums/partner-settlement-cycle.enum';
import { PartnerSettlementDepositMethod } from '../../../modules/partners/domain/enums/partner-settlement-deposit-method.enum';
import { UsdtNetwork } from '../../../modules/partners/domain/enums/usdt-network.enum';
import { PartnerWebhookDeliveryStatus } from '../../../modules/partners/domain/enums/partner-webhook-delivery-status.enum';
import { PartnerChargeSettlementService } from '../../../modules/partners/partner-charge-settlement.service';
import { PartnerClientsService } from '../../../modules/partners/partner-clients.service';
import { PartnerExchangeService } from '../../../modules/partners/partner-exchange.service';
import { PartnerFeePoliciesService } from '../../../modules/partners/partner-fee-policies.service';
import { PartnerMembersService } from '../../../modules/partners/partner-members.service';
import { PartnerPaymentIntentsService } from '../../../modules/partners/partner-payment-intents.service';
import { PartnerSettlementDepositsService } from '../../../modules/partners/partner-settlement-deposits.service';
import { PartnerSettlementPoliciesService } from '../../../modules/partners/partner-settlement-policies.service';
import { PartnerSettlementStatementsService } from '../../../modules/partners/partner-settlement-statements.service';
import { PartnerWalletsService } from '../../../modules/partners/partner-wallets.service';
import { PartnersService } from '../../../modules/partners/partners.service';
import { SAMPLE_PIN, type SampleContext } from './accounts';

const REASON = '샘플 데이터';
/** 업체 등록 시각 — 과거 이력(2026-01-01~)보다 앞서야 화면이 자연스럽다 */
const PARTNER_CREATED_AT = '2025-12-15T10:00:00+09:00';
const SAMPLE_SHOP_ORIGIN = 'http://localhost:5176';
const SAMPLE_SHOP_SERVER = 'http://localhost:5180';
const DEMOMALL_OLD = 'http://localhost:5191';
const DEMOMALL_NEW = 'http://localhost:5192';

/** 업체 연결 키 — 업체가 자기 회원을 부르는 값 */
export function partnerUserKeyOf(loginId: string): string {
  return `seed-${loginId}`;
}

type PartnerSpec = {
  code: 'SAMPLESHOP' | 'DEMOMALL';
  name: string;
  members: Array<{ loginId: string; role: PartnerMemberRole }>;
  origin: string;
  serverUrl: string;
  feeRateBps: number;
  /** 정산 시작(첫 정책 created_at)을 이 시각으로 당긴다 */
  settlementStartedAt: string;
  settlement: {
    cycle: PartnerSettlementCycle;
    weekday?: number;
    monthDay?: number;
  };
  linkedLoginIds: string[];
};

const PARTNERS: PartnerSpec[] = [
  {
    code: 'SAMPLESHOP',
    name: '샘플샵',
    members: [
      { loginId: 'owner01', role: PartnerMemberRole.OWNER },
      { loginId: 'manager01', role: PartnerMemberRole.MANAGER },
    ],
    origin: SAMPLE_SHOP_ORIGIN,
    serverUrl: SAMPLE_SHOP_SERVER,
    feeRateBps: 150,
    settlementStartedAt: '2026-09-01T00:00:00+09:00',
    settlement: { cycle: PartnerSettlementCycle.WEEKLY, weekday: 1 },
    linkedLoginIds: ['user01', 'user02', 'user03', 'user04'],
  },
  {
    code: 'DEMOMALL',
    name: '데모몰',
    members: [{ loginId: 'owner02', role: PartnerMemberRole.OWNER }],
    origin: DEMOMALL_OLD,
    serverUrl: DEMOMALL_OLD,
    feeRateBps: 200,
    settlementStartedAt: '2026-06-01T00:00:00+09:00',
    settlement: { cycle: PartnerSettlementCycle.MONTHLY, monthDay: 1 },
    linkedLoginIds: ['user05', 'user06'],
  },
];

/** 업체·담당자·연동 키·자산·수수료·정산 정책·회원 연결 (과거 이력보다 먼저) */
export async function setupPartners(
  app: INestApplicationContext,
  dataSource: DataSource,
  ctx: SampleContext,
): Promise<void> {
  const partnersService = app.get(PartnersService);
  const membersService = app.get(PartnerMembersService);
  const clientsService = app.get(PartnerClientsService);
  const exchangeService = app.get(PartnerExchangeService);
  const feePoliciesService = app.get(PartnerFeePoliciesService);
  const walletsService = app.get(PartnerWalletsService);
  const settlementPoliciesService = app.get(PartnerSettlementPoliciesService);
  const admin = ctx.sysadminId;

  for (const spec of PARTNERS) {
    const partner = await partnersService.createPartner(
      admin,
      {
        code: spec.code,
        name: spec.name,
        contactName: spec.name + ' 담당',
        contactPhone: '010-7000-1000',
        contactEmail: `${spec.code.toLowerCase()}@example.com`,
        memo: '로컬 샘플 데이터',
        reason: REASON,
      },
      null,
    );
    for (const member of spec.members) {
      await membersService.assignMember(
        admin,
        partner.id,
        {
          userId: ctx.users[member.loginId],
          role: member.role,
          reason: REASON,
        },
        null,
      );
    }

    const issued = await clientsService.createClient(
      admin,
      partner.id,
      {
        environment: PartnerClientEnvironment.SANDBOX,
        clientType: PartnerClientType.SERVER,
        name: `${spec.name} 서버`,
        webhookUrl: `${spec.serverUrl}/brit/webhooks`,
        scopes: Object.values(PartnerClientScopeCode),
        origins: [spec.origin],
        reason: REASON,
      },
      null,
    );
    const operations = await clientsService.updateClient(
      admin,
      partner.id,
      issued.id,
      {
        processingModel: PartnerClientProcessingModel.BRIT_OPERATIONS,
        operationsBaseUrl: spec.serverUrl,
        issueOperationsSigningSecret: true,
        reason: REASON,
      },
      null,
    );
    if (spec.code === 'SAMPLESHOP') {
      ctx.sampleShopSecrets = {
        clientId: issued.clientId,
        apiSecret: required(issued.apiSecretPlaintext, 'API secret'),
        webhookSecret: required(
          issued.webhookSecretPlaintext,
          'webhook secret',
        ),
        operationsSigningSecret: required(
          operations.operationsSigningSecretPlaintext,
          'operations signing secret',
        ),
      };
    }

    const asset = await exchangeService.createAsset(partner.id, {
      assetCode: 'POINT',
      assetName: `${spec.name} 포인트`,
    });
    ctx.partners[spec.code] = {
      partnerId: partner.id,
      clientId: issued.id,
      publicClientId: issued.clientId,
      assetId: asset.id,
    };

    await feePoliciesService.create(
      admin,
      partner.id,
      {
        feeTarget: PartnerFeeTarget.ALL,
        feeRateBps: spec.feeRateBps,
        roundingRule: FeeRoundingRule.FLOOR,
        effectiveFrom: '2026-01-01T00:00:00+09:00',
        reason: REASON,
      },
      null,
    );
    if (spec.code === 'SAMPLESHOP') {
      // 기간 한정 충전 프로모션 — 대시보드 「기간 한정 정책」 비교용
      await feePoliciesService.create(
        admin,
        partner.id,
        {
          feeTarget: PartnerFeeTarget.CHARGE,
          feeRateBps: 50,
          roundingRule: FeeRoundingRule.FLOOR,
          effectiveFrom: '2026-11-20T00:00:00+09:00',
          effectiveTo: '2027-01-01T00:00:00+09:00',
          reason: '연말 충전 프로모션',
        },
        null,
      );
    }
    await walletsService.updateCreditLimit(
      admin,
      partner.id,
      { creditLimit: '5000000', reason: REASON },
      null,
    );

    // 업체를 만들 때 생긴 기본(DAILY) 정책을 정산 시작 시각으로 당기고, 그 뒤 주기를 바꾼다
    await dataSource.query(
      `UPDATE partner_settlement_policies SET created_at = $2 WHERE partner_id = $1`,
      [partner.id, spec.settlementStartedAt],
    );
    await settlementPoliciesService.change(
      admin,
      partner.id,
      {
        cycle: spec.settlement.cycle,
        weekday: spec.settlement.weekday ?? null,
        monthDay: spec.settlement.monthDay ?? null,
        cutoffHour: 0,
        paymentDueDays: 3,
        reason: REASON,
      },
      null,
    );

    for (const loginId of spec.linkedLoginIds) {
      await exchangeService.linkUser(partner.id, {
        userId: ctx.users[loginId],
        partnerUserKey: partnerUserKeyOf(loginId),
      });
    }
    await backdatePartnerSetup(dataSource, partner.id, spec);
  }
}

/**
 * 서비스는 등록 시각을 now로 찍는다 — 과거 이력과 맞게 업체·연동 키·수수료 정책을 등록 시각으로,
 * 정산 정책은 정산 시작 시각으로 옮긴다(첫 정책 = 시작 시각, 바꾼 정책 = 그 직후).
 */
async function backdatePartnerSetup(
  dataSource: DataSource,
  partnerId: string,
  spec: PartnerSpec,
): Promise<void> {
  for (const table of [
    'partners',
    'partner_clients',
    'partner_assets',
    'partner_coin_wallets',
    'partner_fee_policies',
  ]) {
    const idColumn = table === 'partners' ? 'id' : 'partner_id';
    await dataSource.query(
      `UPDATE ${table} SET created_at = $2, updated_at = $2 WHERE ${idColumn} = $1`,
      [partnerId, PARTNER_CREATED_AT],
    );
  }
  await dataSource.query(
    `UPDATE partner_members SET created_at = $2, updated_at = $2, joined_at = $2 WHERE partner_id = $1`,
    [partnerId, PARTNER_CREATED_AT],
  );
  await dataSource.query(
    `UPDATE partner_settlement_policies
        SET created_at = CASE WHEN is_current THEN $2::timestamptz + interval '1 minute' ELSE $2::timestamptz END
      WHERE partner_id = $1`,
    [partnerId, spec.settlementStartedAt],
  );
}

function required(value: string | null, label: string): string {
  if (!value) {
    throw new Error(`연동 키 ${label}이 발급되지 않았어요.`);
  }
  return value;
}

/** 1×1 투명 PNG — 정산 입금 증빙 샘플 */
const SAMPLE_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64',
);

type StatementRow = {
  id: string;
  total_amount: string;
  period_end: Date;
};

/** 서비스는 발행 시각을 DB 기본값(now)으로 찍는다 — 스케줄러가 돌았을 시각으로 맞춘다 */
async function backdateStatements(
  dataSource: DataSource,
  statementIds: string[],
  issuedAt: Date,
): Promise<void> {
  await dataSource.query(
    `UPDATE partner_settlement_statements SET created_at = $2, updated_at = $2 WHERE id = ANY($1)`,
    [statementIds, issuedAt],
  );
  await dataSource.query(
    `UPDATE partner_settlement_statement_items SET created_at = $2 WHERE statement_id = ANY($1)`,
    [statementIds, issuedAt],
  );
  await dataSource.query(
    `UPDATE partner_settlement_events SET created_at = $2
      WHERE entity_type = $3 AND action = $4 AND entity_id = ANY($1)`,
    [
      statementIds,
      issuedAt,
      PartnerSettlementEntityType.STATEMENT,
      PartnerSettlementEventAction.STATEMENT_CREATED,
    ],
  );
}

/** 과거 수수료로 정산서를 만들고, 입금·배분·반환·증빙까지 남긴다 */
export async function seedSettlements(
  app: INestApplicationContext,
  dataSource: DataSource,
  ctx: SampleContext,
): Promise<void> {
  const statementsService = app.get(PartnerSettlementStatementsService);
  const depositsService = app.get(PartnerSettlementDepositsService);
  const actor = { userId: ctx.sysadminId, ipAddress: null };

  // 스케줄러처럼 매일 00:10(KST)에 돌린 것으로 친다 — 정산서가 기간 마감 직후 발행되어
  // 납부 기한이 지난 정산서(연체)도 생긴다
  const dayMs = 86_400_000;
  for (const spec of PARTNERS) {
    const { partnerId } = ctx.partners[spec.code];
    const firstRunAt =
      new Date(spec.settlementStartedAt).getTime() + 10 * 60_000;
    for (let at = firstRunAt; at < ctx.now.getTime(); at += dayMs) {
      const issuedAt = new Date(at);
      const created = await statementsService.generateScheduled(
        partnerId,
        issuedAt,
      );
      if (created.length > 0) {
        await backdateStatements(
          dataSource,
          created.map((statement) => statement.id),
          issuedAt,
        );
      }
    }
    await statementsService.generateScheduled(partnerId, ctx.now);
  }

  const statementsOf = async (partnerId: string): Promise<StatementRow[]> =>
    dataSource.query(
      `SELECT id, total_amount, period_end FROM partner_settlement_statements
        WHERE partner_id = $1 AND status <> 'VOID' AND total_amount > 0
        ORDER BY period_end`,
      [partnerId],
    );
  const daysAgo = (days: number) =>
    new Date(ctx.now.getTime() - days * 86_400_000).toISOString();

  // 샘플샵: 오래된 정산서 전액(PAID) · 끝에서 두 번째 절반(PARTIALLY_PAID) · 최신 미납(ISSUED)
  const shop = ctx.partners.SAMPLESHOP;
  const shopStatements = await statementsOf(shop.partnerId);
  const cutoff = ctx.now.getTime() - 21 * 86_400_000;
  const old = shopStatements.filter(
    (statement) => new Date(statement.period_end).getTime() < cutoff,
  );
  const secondLast = shopStatements.at(-2);
  if (old.length > 0) {
    const total = old.reduce((sum, s) => sum + BigInt(s.total_amount), 0n);
    const paid = await depositsService.record(
      actor,
      shop.partnerId,
      {
        method: PartnerSettlementDepositMethod.BANK_TRANSFER,
        depositedAt: daysAgo(20),
        krwAmount: total.toString(),
        depositorName: '(주)샘플샵',
        bankTransactionId: 'SEED-BANK-0001',
        memo: '지난 정산분 일괄 입금',
        allocations: old.map((statement) => ({
          statementId: statement.id,
          krwAmount: statement.total_amount,
        })),
      },
      'seed-sample-deposit-1',
      ctx.now,
    );
    await depositsService.attachFiles(actor, shop.partnerId, paid.id, [
      {
        fieldname: 'files',
        originalname: '이체확인증.png',
        encoding: '7bit',
        mimetype: 'image/png',
        size: SAMPLE_PNG.length,
        buffer: SAMPLE_PNG,
      } as Express.Multer.File,
    ]);
  }
  if (secondLast && !old.some((statement) => statement.id === secondLast.id)) {
    const half = (BigInt(secondLast.total_amount) / 2n || 1n).toString();
    const partial = await depositsService.record(
      actor,
      shop.partnerId,
      {
        method: PartnerSettlementDepositMethod.BANK_TRANSFER,
        depositedAt: daysAgo(2),
        krwAmount: half,
        depositorName: '(주)샘플샵',
        bankTransactionId: 'SEED-BANK-0002',
        memo: '부분 입금',
      },
      'seed-sample-deposit-2',
      ctx.now,
    );
    await depositsService.allocate(
      actor,
      shop.partnerId,
      partial.id,
      { allocations: [{ statementId: secondLast.id, krwAmount: half }] },
      ctx.now,
    );
  }
  // 정산서 없이 잘못 들어온 입금 → 일부 반환
  const over = await depositsService.record(
    actor,
    shop.partnerId,
    {
      method: PartnerSettlementDepositMethod.BANK_TRANSFER,
      depositedAt: daysAgo(1),
      krwAmount: '50000',
      depositorName: '(주)샘플샵',
      bankTransactionId: 'SEED-BANK-0003',
      memo: '중복 송금',
    },
    'seed-sample-deposit-3',
    ctx.now,
  );
  await depositsService.recordRefund(actor, shop.partnerId, over.id, {
    krwAmount: '30000',
    refundedAt: ctx.now.toISOString(),
    reference: 'SEED-REFUND-0001',
    reason: '중복 송금분 반환',
  });

  // 데모몰: 최신 한 장만 빼고 USDT로 정산 — 남은 한 장은 기한이 지난 미납
  const mall = ctx.partners.DEMOMALL;
  const mallStatements = (await statementsOf(mall.partnerId)).slice(0, -1);
  if (mallStatements.length > 0) {
    const total = mallStatements.reduce(
      (sum, s) => sum + BigInt(s.total_amount),
      0n,
    );
    // 1 USDT = 1,400원 — 원 단위 금액이 정확히 나오게 USDT 수량을 맞춘다
    const rate = 1400n;
    const assetMicro = (total * 1_000_000n + rate - 1n) / rate;
    const assetAmount = `${assetMicro / 1_000_000n}.${(assetMicro % 1_000_000n)
      .toString()
      .padStart(6, '0')}`;
    const krwAmount = ((assetMicro * rate) / 1_000_000n).toString();
    await depositsService.record(
      actor,
      mall.partnerId,
      {
        method: PartnerSettlementDepositMethod.USDT,
        depositedAt: daysAgo(10),
        network: UsdtNetwork.TRON_TRC20,
        txHash: 'a1'.repeat(32),
        eventIndex: 0,
        assetAmount,
        exchangeRate: '1400',
        fromAddress: 'TSeedDemoMallFromAddress000000001',
        toAddress: 'TSeedBritTreasuryAddress000000001',
        krwAmount,
        memo: '데모몰 정산 USDT 입금',
        allocations: mallStatements.map((statement) => ({
          statementId: statement.id,
          krwAmount: statement.total_amount,
        })),
      },
      'seed-sample-deposit-4',
      ctx.now,
    );
  }
}

type ExchangeInput = {
  partner: 'SAMPLESHOP' | 'DEMOMALL';
  loginId: string;
  type: PartnerExchangeType;
  amount: string;
  orderId: string;
  /** 차감 응답의 업체 거래 ID가 전환에 기록된 ID와 달라 증빙이 맞지 않는 경우 → 업체 결과 확인 필요 */
  isMissingEvidence?: boolean;
};

/** 실제 인텐트 → PIN 승인 → (업체 응답 흉내) → 확정. 업체 서버를 부르지 않는다 */
async function runExchange(
  app: INestApplicationContext,
  dataSource: DataSource,
  ctx: SampleContext,
  input: ExchangeInput,
): Promise<string> {
  const intentsService = app.get(PartnerPaymentIntentsService);
  const settlementService = app.get(PartnerChargeSettlementService);
  const partner = ctx.partners[input.partner];

  const intent = await intentsService.create(
    partner.partnerId,
    partner.clientId,
    {
      exchangeType: input.type,
      externalOrderId: input.orderId,
      partnerUserKey: partnerUserKeyOf(input.loginId),
      amount: input.amount,
      returnOrigin:
        input.partner === 'SAMPLESHOP' ? SAMPLE_SHOP_ORIGIN : DEMOMALL_OLD,
      assetCode: 'POINT',
    },
  );
  await intentsService.authorize(intent.intentId, ctx.users[input.loginId], {
    pin: SAMPLE_PIN,
  });
  const [{ partner_exchange_id: exchangeId }]: Array<{
    partner_exchange_id: string;
  }> = await dataSource.query(
    `SELECT partner_exchange_id FROM partner_payment_intents WHERE id = $1`,
    [intent.intentId],
  );

  const partnerTransactionId = `ptx-${input.orderId}`;
  await dataSource.query(
    `UPDATE partner_exchanges
        SET status = $2, partner_processing_at = now(), external_result_status = $3,
            external_result_at = now(), partner_transaction_id = $4
      WHERE id = $1`,
    [
      exchangeId,
      PartnerExchangeStatus.PARTNER_PROCESSING,
      PartnerExternalResultStatus.SUCCEEDED,
      partnerTransactionId,
    ],
  );
  // 외부 결과가 성공이면 업체 호출 기록도 있다. 증빙 불일치 건은 응답 거래 ID만 다르게 남긴다
  await dataSource.query(
    `INSERT INTO partner_exchange_attempts (partner_exchange_id, attempt_no, attempt_type,
       request_id, result, partner_status, partner_transaction_id, http_status, completed_at)
     VALUES ($1, 1, $2, gen_random_uuid(), $3, $4, $5, 200, now())`,
    [
      exchangeId,
      input.type === PartnerExchangeType.CHARGE
        ? PartnerExchangeAttemptType.CREDIT
        : PartnerExchangeAttemptType.DEBIT,
      PartnerExchangeAttemptResult.SUCCEEDED,
      PartnerExternalResultStatus.SUCCEEDED,
      input.isMissingEvidence
        ? `${partnerTransactionId}-debit`
        : partnerTransactionId,
    ],
  );
  // 워커가 업체 서버를 부르지 않게 작업을 끝난 상태로 둔다
  await dataSource.query(
    `UPDATE partner_exchange_jobs SET status = $2, completed_at = now() WHERE partner_exchange_id = $1`,
    [exchangeId, PartnerExchangeJobStatus.COMPLETED],
  );

  if (input.type === PartnerExchangeType.CHARGE) {
    await settlementService.commit(exchangeId);
  } else {
    await settlementService.commitRedeem(exchangeId);
  }
  if (input.isMissingEvidence) {
    // 워커가 증빙 없는 확정을 만나면 결과 확인 대기(MANUAL_REVIEW·상태 조회)로 미룬다 — 같은 모양으로 둔다.
    // 다음 조회는 하루 뒤로 잡아 테스트 중에 저절로 풀리지 않게 한다
    await dataSource.query(
      `UPDATE partner_exchange_jobs
          SET status = $2, job_type = $3, last_error_code = 'RECONCILIATION_REQUIRED',
              attempt_count = 1, completed_at = NULL, next_run_at = now() + interval '1 day'
        WHERE partner_exchange_id = $1`,
      [
        exchangeId,
        PartnerExchangeJobStatus.MANUAL_REVIEW,
        PartnerExchangeJobType.STATUS_SYNC,
      ],
    );
  }
  return exchangeId;
}

/** 오늘의 충전·환전 · 업체 결과 확인 필요 1건 · 취소 인텐트 · 데모몰 도메인 이전 */
export async function seedLivePartnerFlows(
  app: INestApplicationContext,
  dataSource: DataSource,
  ctx: SampleContext,
): Promise<void> {
  const intentsService = app.get(PartnerPaymentIntentsService);
  const clientsService = app.get(PartnerClientsService);
  const charge = PartnerExchangeType.CHARGE;
  const redeem = PartnerExchangeType.REDEEM;

  await runExchange(app, dataSource, ctx, {
    partner: 'SAMPLESHOP',
    loginId: 'user01',
    type: charge,
    amount: '50000',
    orderId: 'seed-shop-charge-1',
  });
  await runExchange(app, dataSource, ctx, {
    partner: 'SAMPLESHOP',
    loginId: 'user02',
    type: charge,
    amount: '30000',
    orderId: 'seed-shop-charge-2',
  });
  await runExchange(app, dataSource, ctx, {
    partner: 'SAMPLESHOP',
    loginId: 'user03',
    type: redeem,
    amount: '20000',
    orderId: 'seed-shop-redeem-1',
  });
  await runExchange(app, dataSource, ctx, {
    partner: 'SAMPLESHOP',
    loginId: 'user04',
    type: redeem,
    amount: '15000',
    orderId: 'seed-shop-redeem-2',
    isMissingEvidence: true,
  });

  const cancelled = await intentsService.create(
    ctx.partners.SAMPLESHOP.partnerId,
    ctx.partners.SAMPLESHOP.clientId,
    {
      exchangeType: charge,
      externalOrderId: 'seed-shop-charge-cancelled',
      partnerUserKey: partnerUserKeyOf('user01'),
      amount: '10000',
      returnOrigin: SAMPLE_SHOP_ORIGIN,
      assetCode: 'POINT',
    },
  );
  await intentsService.cancel(cancelled.intentId, ctx.users.user01);

  // 데모몰 도메인 이전: 옛 주소로 쌓인 웹훅 3건 중 1건은 실패로 끝났고, 나머지는 새 주소로 옮겨진다
  for (const [index, loginId] of ['user05', 'user06', 'user05'].entries()) {
    await runExchange(app, dataSource, ctx, {
      partner: 'DEMOMALL',
      loginId,
      type: charge,
      amount: String(20000 + index * 5000),
      orderId: `seed-mall-charge-${index + 1}`,
    });
  }
  const mall = ctx.partners.DEMOMALL;
  await dataSource.query(
    `UPDATE partner_webhook_deliveries
        SET status = $2, attempt_count = 5, http_status = 502,
            last_error = '502 Bad Gateway (옛 서버 종료)', next_attempt_at = now()
      WHERE id = (SELECT id FROM partner_webhook_deliveries
                   WHERE partner_client_id = $1 ORDER BY created_at LIMIT 1)`,
    [mall.clientId, PartnerWebhookDeliveryStatus.FAILED],
  );
  await clientsService.updateClient(
    ctx.sysadminId,
    mall.partnerId,
    mall.clientId,
    {
      webhookUrl: `${DEMOMALL_NEW}/brit/webhooks`,
      operationsBaseUrl: DEMOMALL_NEW,
      origins: [DEMOMALL_NEW],
      reason: '업체 도메인 이전 (old → new)',
    },
    null,
  );
}
