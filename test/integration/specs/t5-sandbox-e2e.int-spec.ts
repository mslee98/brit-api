/**
 * TQ-5: Sandbox E2E — CHARGE·REDEEM 끝단 흐름 (merchant.md §19 핵심 시나리오).
 *
 * 업체 서버 → Brit 업체 API(Client Secret 인증) → Embed(로그인·PIN) → hold →
 * Worker → 업체 Operations(실제 HTTP · HMAC) → settle(원장) → Webhook(실제 HTTP · HMAC) → 업체 조회.
 *
 * 바꾼 것: 사용자 로그인(JWT → 헤더) · PIN 저장소 · 알림. 그 밖은 전부 실제 코드와 실 Postgres다.
 * 업체 서버(FakePartnerServer)는 Brit 코드를 쓰지 않고 계약대로 서명을 직접 검증한다.
 */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { App } from 'supertest/types';
import { DataSource } from 'typeorm';

import { UserCoinWalletEntity } from '../../../src/modules/coins/infrastructure/entities/user-coin-wallet.entity';
import { PartnerExchangeType } from '../../../src/modules/partners/domain/enums/partner-exchange-type.enum';
import { PartnerPaymentIntentStatus } from '../../../src/modules/partners/domain/enums/partner-payment-intent-status.enum';
import { PartnerWebhookDeliveryStatus } from '../../../src/modules/partners/domain/enums/partner-webhook-delivery-status.enum';
import { PartnerExchangeEntity } from '../../../src/modules/partners/infrastructure/entities/partner-exchange.entity';
import { PartnerWebhookDeliveryEntity } from '../../../src/modules/partners/infrastructure/entities/partner-webhook-delivery.entity';
import { FakePartnerServer } from '../setup/fake-partner-server';
import {
  destroySharedIntegrationDataSource,
  resetIntegrationDb,
} from '../setup/harness';
import {
  createSandboxE2eApp,
  makeRetriesDue,
  SANDBOX_PIN,
  SANDBOX_RETURN_ORIGIN,
  SANDBOX_USER_HEADER,
  SandboxE2eApp,
  SandboxPartner,
  seedSandboxPartner,
} from '../setup/sandbox-e2e';

type IntentView = {
  intentId: string;
  status: PartnerPaymentIntentStatus;
  partnerExchangeId: string | null;
  failureCode: string | null;
  chargeAmountMs: string | null;
};

describe('T5 Sandbox E2E (CHARGE · REDEEM)', () => {
  const server = new FakePartnerServer(
    `ops-secret-${randomUUID()}`,
    `webhook-secret-${randomUUID()}`,
  );
  let ds: DataSource;
  let sandbox: SandboxE2eApp;
  let app: INestApplication;

  beforeAll(async () => {
    await server.start();
    ds = await resetIntegrationDb();
    sandbox = await createSandboxE2eApp(ds);
    app = sandbox.app;
  });

  beforeEach(async () => {
    await resetIntegrationDb();
    server.reset();
    sandbox.notifyReconRequired.mockClear();
  });

  afterAll(async () => {
    await app?.close();
    await server.stop();
    await destroySharedIntegrationDataSource();
  });

  // ── 업체 서버 · Embed 호출 ──────────────────────────────────────────

  function httpServer(): App {
    return app.getHttpServer() as App;
  }

  function createIntent(
    partner: SandboxPartner,
    body: Record<string, unknown>,
  ): request.Test {
    return request(httpServer())
      .post('/v1/partner/payments/intents')
      .set('X-Partner-Client-Id', partner.clientId)
      .set('X-Partner-Api-Secret', partner.apiSecret)
      .send({
        partnerUserKey: partner.partnerUserKey,
        returnOrigin: SANDBOX_RETURN_ORIGIN,
        ...body,
      });
  }

  async function getIntentAsPartner(
    partner: SandboxPartner,
    intentId: string,
  ): Promise<IntentView> {
    const res = await request(httpServer())
      .get(`/v1/partner/payments/intents/${intentId}`)
      .set('X-Partner-Client-Id', partner.clientId)
      .set('X-Partner-Api-Secret', partner.apiSecret)
      .expect(200);
    return res.body as IntentView;
  }

  function embed(
    userId: string,
    method: 'get' | 'post',
    path: string,
  ): request.Test {
    return request(httpServer())
      [method](`/v1/embed/intents${path}`)
      .set(SANDBOX_USER_HEADER, userId);
  }

  /** 업체가 Intent를 만들고, 사용자가 Embed에서 금액 확정·PIN 승인까지 마친다. */
  async function startCharge(
    partner: SandboxPartner,
    amount: string,
  ): Promise<string> {
    const created = await createIntent(partner, {
      exchangeType: PartnerExchangeType.CHARGE,
      externalOrderId: `sbx-charge-${randomUUID().slice(0, 8)}`,
    }).expect(201);
    const intentId = (created.body as { intentId: string }).intentId;

    await embed(partner.user.id, 'post', `/${intentId}/lock`)
      .send({ amount })
      .expect(200);
    const authorized = await embed(
      partner.user.id,
      'post',
      `/${intentId}/authorize`,
    )
      .send({ pin: SANDBOX_PIN })
      .expect(200);
    expect((authorized.body as { status: string }).status).toBe(
      PartnerPaymentIntentStatus.PAYMENT_PROCESSING,
    );
    return intentId;
  }

  async function startRedeem(
    partner: SandboxPartner,
    amount: string,
  ): Promise<string> {
    const created = await createIntent(partner, {
      exchangeType: PartnerExchangeType.REDEEM,
      externalOrderId: `sbx-redeem-${randomUUID().slice(0, 8)}`,
      amount,
    }).expect(201);
    const intentId = (created.body as { intentId: string }).intentId;

    const authorized = await embed(
      partner.user.id,
      'post',
      `/${intentId}/authorize`,
    )
      .send({ pin: SANDBOX_PIN })
      .expect(200);
    expect((authorized.body as { status: string }).status).toBe(
      PartnerPaymentIntentStatus.PAYMENT_PROCESSING,
    );
    return intentId;
  }

  // ── 원장 조회 ───────────────────────────────────────────────────

  async function userWallet(userId: string): Promise<UserCoinWalletEntity> {
    return ds
      .getRepository(UserCoinWalletEntity)
      .findOneOrFail({ where: { userId } });
  }

  /** 사용자 MS 총량 (가용 + 잠금, 판매 가능 여부 무관) */
  function totalMs(wallet: UserCoinWalletEntity): bigint {
    return (
      BigInt(wallet.nonSellableBalance) +
      BigInt(wallet.sellableBalance) +
      BigInt(wallet.lockedNonSellableBalance) +
      BigInt(wallet.lockedSellableBalance) +
      BigInt(wallet.pendingSellableBalance)
    );
  }

  async function partnerLedgerTypes(exchangeId: string): Promise<string[]> {
    const rows: Array<{ entry_type: string }> = await ds.query(
      `SELECT entry_type
         FROM partner_coin_ledger_entries
        WHERE reference_id = $1
        ORDER BY created_at ASC, sequence_no ASC`,
      [exchangeId],
    );
    return rows.map((r) => r.entry_type);
  }

  async function userLedgerTypes(exchangeId: string): Promise<string[]> {
    const rows: Array<{ entry_type: string }> = await ds.query(
      `SELECT entry_type
         FROM coin_ledger_entries
        WHERE reference_id = $1
        ORDER BY created_at ASC, sequence_no ASC`,
      [exchangeId],
    );
    return rows.map((r) => r.entry_type);
  }

  async function deliveriesOf(
    exchangeId: string,
  ): Promise<PartnerWebhookDeliveryEntity[]> {
    return ds.query(
      `SELECT d.status, d.attempt_count AS "attemptCount"
         FROM partner_webhook_deliveries d
         JOIN partner_exchange_events e ON e.id = d.partner_exchange_event_id
        WHERE e.partner_exchange_id = $1`,
      [exchangeId],
    );
  }

  async function runJobs(): Promise<void> {
    await sandbox.jobsWorker.processBatch();
  }

  async function runWebhooks(): Promise<void> {
    await sandbox.webhookWorker.processBatch();
  }

  function opsPosts() {
    return server.opsRequests.filter((r) => r.method === 'POST');
  }

  function opsGets() {
    return server.opsRequests.filter((r) => r.method === 'GET');
  }

  // ── 시나리오 ────────────────────────────────────────────────────

  it('T5-a CHARGE 정상: Intent → 금액 확정 → PIN → CREDIT(서명 검증) → settle → Webhook → 업체 조회 COMPLETED', async () => {
    const partner = await seedSandboxPartner(ds, server, {
      userNonSellableMs: '50000',
    });

    const intentId = await startCharge(partner, '12000');

    // hold 직후: 사용자 MS 잠금, 업체 호출 전
    const held = await userWallet(partner.user.id);
    expect(held.nonSellableBalance).toBe('38000');
    expect(held.lockedNonSellableBalance).toBe('12000');
    expect(opsPosts()).toHaveLength(0);

    await runJobs();

    // 업체: 서명이 맞는 CREDIT 1건을 받았다
    expect(opsPosts()).toHaveLength(1);
    expect(server.opsRequests.every((r) => r.signatureValid)).toBe(true);
    const intent = await getIntentAsPartner(partner, intentId);
    const exchangeId = intent.partnerExchangeId!;
    const applied = server.ledger.get(exchangeId);
    expect(applied).toMatchObject({
      operation: 'CREDIT',
      amount: '12000',
      partnerUserKey: partner.partnerUserKey,
      status: 'SUCCEEDED',
      postCount: 1,
    });
    expect(opsPosts()[0].body).toMatchObject({
      exchangeId,
      intentId,
      operation: 'CREDIT',
    });

    // Brit 원장: MS 잠금분이 실제 차감되고, 업체 충전 원장이 생긴다
    expect(intent.status).toBe(PartnerPaymentIntentStatus.COMPLETED);
    const settled = await userWallet(partner.user.id);
    expect(settled.nonSellableBalance).toBe('38000');
    expect(settled.lockedNonSellableBalance).toBe('0');
    expect(totalMs(settled)).toBe(38000n);
    expect(await userLedgerTypes(exchangeId)).toEqual([
      'PARTNER_CHARGE_LOCKED',
      'PARTNER_CHARGE_DEBIT',
    ]);
    expect(await partnerLedgerTypes(exchangeId)).toContain('CHARGE_CREDIT');
    const exchange = await ds
      .getRepository(PartnerExchangeEntity)
      .findOneOrFail({ where: { id: exchangeId } });
    expect(exchange.partnerTransactionId).toBe(applied!.partnerTransactionId);

    // Webhook: 서명 검증을 통과한 완료 알림 1건, 업체 조회와 같은 값
    await runWebhooks();
    const accepted = server.webhooks.filter((w) => w.accepted);
    expect(accepted).toHaveLength(1);
    expect(accepted[0].signatureValid).toBe(true);
    expect(accepted[0].body).toMatchObject({
      event: 'MERCHANT_PAYMENT_COMPLETED',
      intentId,
      exchangeId,
      externalOrderId: expect.any(String) as unknown,
      amount: '12000',
      partnerUserKey: partner.partnerUserKey,
      partnerTransactionId: applied!.partnerTransactionId,
      failureCode: null,
    });
    expect(accepted[0].body.eventId).toBe(accepted[0].eventId);

    // 워커를 더 돌려도 업체 호출·Webhook이 늘지 않는다
    await makeRetriesDue(ds);
    await runJobs();
    await runWebhooks();
    expect(opsPosts()).toHaveLength(1);
    expect(server.acceptedWebhookEventIds()).toHaveLength(1);
    expect((await userWallet(partner.user.id)).nonSellableBalance).toBe(
      '38000',
    );
  });

  it('T5-b REDEEM 정상: Intent(금액) → PIN → 업체 여력 예약 → DEBIT(서명 검증) → 사용자 MS 지급 → Webhook', async () => {
    const partner = await seedSandboxPartner(ds, server, {
      userNonSellableMs: '0',
      partnerCreditLimit: '100000',
    });

    const intentId = await startRedeem(partner, '7000');
    await runJobs();

    const intent = await getIntentAsPartner(partner, intentId);
    const exchangeId = intent.partnerExchangeId!;
    expect(intent.status).toBe(PartnerPaymentIntentStatus.COMPLETED);
    expect(server.ledger.get(exchangeId)).toMatchObject({
      operation: 'DEBIT',
      amount: '7000',
      status: 'SUCCEEDED',
      postCount: 1,
    });
    expect(server.opsRequests.every((r) => r.signatureValid)).toBe(true);

    // 사용자 MS +7000, 업체 예약은 소진
    expect(totalMs(await userWallet(partner.user.id))).toBe(7000n);
    expect(await userLedgerTypes(exchangeId)).toEqual([
      'PARTNER_REDEEM_CREDIT',
    ]);
    expect(await partnerLedgerTypes(exchangeId)).toEqual([
      'REDEEM_RESERVE',
      'REDEEM_RESERVE_CONSUME',
    ]);

    await runWebhooks();
    const accepted = server.webhooks.filter((w) => w.accepted);
    expect(accepted).toHaveLength(1);
    expect(accepted[0].body).toMatchObject({
      event: 'MERCHANT_PAYMENT_COMPLETED',
      intentId,
      exchangeId,
      amount: '7000',
    });
  });

  it('T5-c 업체가 반영 후 500 응답 → 결과 모름 → STATUS 조회로 복구 · 업체 변경 1회 · 차감 1회', async () => {
    const partner = await seedSandboxPartner(ds, server, {
      userNonSellableMs: '50000',
    });
    server.opsMode = 'APPLY_THEN_500';

    const intentId = await startCharge(partner, '10000');
    await runJobs();

    // 업체는 반영했지만 Brit은 결과를 모른다: 확정·Webhook 금지, MS는 잠금 유지
    let intent = await getIntentAsPartner(partner, intentId);
    expect(intent.status).toBe(PartnerPaymentIntentStatus.PAYMENT_PROCESSING);
    const exchangeId = intent.partnerExchangeId!;
    expect(server.ledger.get(exchangeId)?.status).toBe('SUCCEEDED');
    const pending = await userWallet(partner.user.id);
    expect(pending.lockedNonSellableBalance).toBe('10000');
    await runWebhooks();
    expect(server.webhooks).toHaveLength(0);

    // 재시도 시점: CREDIT을 다시 보내지 않고 상태를 조회해 확정한다
    server.opsMode = 'SUCCEEDED';
    await makeRetriesDue(ds);
    await runJobs();

    intent = await getIntentAsPartner(partner, intentId);
    expect(intent.status).toBe(PartnerPaymentIntentStatus.COMPLETED);
    expect(opsPosts()).toHaveLength(1);
    expect(opsGets().length).toBeGreaterThanOrEqual(1);
    expect(server.ledger.get(exchangeId)?.postCount).toBe(1);

    const settled = await userWallet(partner.user.id);
    expect(settled.nonSellableBalance).toBe('40000');
    expect(settled.lockedNonSellableBalance).toBe('0');
    expect(
      (await userLedgerTypes(exchangeId)).filter(
        (t) => t === 'PARTNER_CHARGE_DEBIT',
      ),
    ).toHaveLength(1);

    await runWebhooks();
    expect(server.acceptedWebhookEventIds()).toHaveLength(1);
  });

  it('T5-d 업체가 반영 후 연결을 끊음(REDEEM) → STATUS 조회로 복구 · 사용자 지급 1회', async () => {
    const partner = await seedSandboxPartner(ds, server, {
      userNonSellableMs: '0',
    });
    server.opsMode = 'APPLY_THEN_DROP';

    const intentId = await startRedeem(partner, '5000');
    await runJobs();

    let intent = await getIntentAsPartner(partner, intentId);
    expect(intent.status).toBe(PartnerPaymentIntentStatus.PAYMENT_PROCESSING);
    expect(totalMs(await userWallet(partner.user.id))).toBe(0n);

    server.opsMode = 'SUCCEEDED';
    await makeRetriesDue(ds);
    await runJobs();
    // 한 번 더 돌려도 중복 지급이 없어야 한다
    await makeRetriesDue(ds);
    await runJobs();

    intent = await getIntentAsPartner(partner, intentId);
    expect(intent.status).toBe(PartnerPaymentIntentStatus.COMPLETED);
    expect(opsPosts()).toHaveLength(1);
    expect(totalMs(await userWallet(partner.user.id))).toBe(5000n);
    expect(await userLedgerTypes(intent.partnerExchangeId!)).toEqual([
      'PARTNER_REDEEM_CREDIT',
    ]);
  });

  it('T5-e 업체가 FAILED 응답 → 잠금 해제 · Intent FAILED · 실패 Webhook', async () => {
    const partner = await seedSandboxPartner(ds, server, {
      userNonSellableMs: '50000',
    });
    server.opsMode = 'FAILED';

    const intentId = await startCharge(partner, '15000');
    await runJobs();

    const intent = await getIntentAsPartner(partner, intentId);
    expect(intent.status).toBe(PartnerPaymentIntentStatus.FAILED);
    expect(intent.failureCode).not.toBeNull();

    // 사용자 MS 원상복구
    const wallet = await userWallet(partner.user.id);
    expect(wallet.nonSellableBalance).toBe('50000');
    expect(wallet.lockedNonSellableBalance).toBe('0');
    expect(await userLedgerTypes(intent.partnerExchangeId!)).not.toContain(
      'PARTNER_CHARGE_DEBIT',
    );

    await runWebhooks();
    const accepted = server.webhooks.filter((w) => w.accepted);
    expect(accepted).toHaveLength(1);
    expect(accepted[0].body).toMatchObject({
      event: 'MERCHANT_PAYMENT_FAILED',
      intentId,
      failureCode: intent.failureCode,
    });
  });

  it('T5-f Webhook 수신 실패 → 재시도 → 같은 eventId로 1번만 처리', async () => {
    const partner = await seedSandboxPartner(ds, server, {
      userNonSellableMs: '50000',
    });
    server.webhookFailuresRemaining = 2;

    const intentId = await startCharge(partner, '3000');
    await runJobs();
    const exchangeId = (await getIntentAsPartner(partner, intentId))
      .partnerExchangeId!;

    await runWebhooks();
    await makeRetriesDue(ds);
    await runWebhooks();
    expect(server.acceptedWebhookEventIds()).toHaveLength(0);
    expect((await deliveriesOf(exchangeId))[0].status).toBe(
      PartnerWebhookDeliveryStatus.PENDING,
    );

    await makeRetriesDue(ds);
    await runWebhooks();
    await makeRetriesDue(ds);
    await runWebhooks();

    // 3번 시도 모두 같은 eventId · 모두 서명 통과 · 수락은 1번
    expect(server.webhooks).toHaveLength(3);
    expect(new Set(server.webhooks.map((w) => w.eventId)).size).toBe(1);
    expect(server.webhooks.every((w) => w.signatureValid)).toBe(true);
    expect(server.acceptedWebhookEventIds()).toHaveLength(1);
    const [delivery] = await deliveriesOf(exchangeId);
    expect(delivery.status).toBe(PartnerWebhookDeliveryStatus.DELIVERED);
    expect(Number(delivery.attemptCount)).toBe(3);
  });

  it('T5-g 경계: 잘못된 Secret 403 · 다른 업체 Intent 404 · 다른 사용자/틀린 PIN은 hold 불가', async () => {
    const partnerA = await seedSandboxPartner(ds, server, {
      userNonSellableMs: '50000',
    });
    const partnerB = await seedSandboxPartner(ds, server, {
      userNonSellableMs: '50000',
    });

    const badSecret = await createIntent(
      { ...partnerA, apiSecret: `${partnerA.apiSecret}x` },
      {
        exchangeType: PartnerExchangeType.CHARGE,
        externalOrderId: 'sbx-bad-secret-01',
      },
    ).expect(403);
    expect((badSecret.body as { code: string }).code).toBe(
      'PARTNER_CLIENT_AUTH_INVALID',
    );

    const created = await createIntent(partnerA, {
      exchangeType: PartnerExchangeType.CHARGE,
      externalOrderId: 'sbx-isolation-01',
      amount: '1000',
    }).expect(201);
    const intentId = (created.body as { intentId: string }).intentId;

    // 업체 B는 업체 A의 Intent를 볼 수 없다
    await request(httpServer())
      .get(`/v1/partner/payments/intents/${intentId}`)
      .set('X-Partner-Client-Id', partnerB.clientId)
      .set('X-Partner-Api-Secret', partnerB.apiSecret)
      .expect(404);

    // 업체 A와 연결되지 않은 사용자(B 회원)는 승인할 수 없다
    const otherUser = await embed(
      partnerB.user.id,
      'post',
      `/${intentId}/authorize`,
    ).send({ pin: SANDBOX_PIN });
    expect(otherUser.status).toBeGreaterThanOrEqual(400);

    // 틀린 PIN은 거절되고 잠금이 생기지 않는다
    const wrongPin = await embed(
      partnerA.user.id,
      'post',
      `/${intentId}/authorize`,
    ).send({ pin: '000000' });
    expect(wrongPin.status).toBeGreaterThanOrEqual(400);

    const intent = await getIntentAsPartner(partnerA, intentId);
    expect(intent.status).toBe(PartnerPaymentIntentStatus.CREATED);
    expect(intent.partnerExchangeId).toBeNull();
    expect((await userWallet(partnerA.user.id)).lockedNonSellableBalance).toBe(
      '0',
    );
    await runJobs();
    expect(server.opsRequests).toHaveLength(0);
  });
});
