import { createHash, createHmac, randomUUID, timingSafeEqual } from 'crypto';
import { createServer, IncomingMessage, Server, ServerResponse } from 'http';
import { AddressInfo } from 'net';

/**
 * TQ-5: 샌드박스 업체 서버 대역 (실제 HTTP · 127.0.0.1 임의 포트).
 *
 * Brit 코드를 import하지 않고 업체 계약(merchant.md §6)대로 서명을 직접 검증한다.
 * 그래서 Brit 서명 코드가 계약과 어긋나면 이 서버가 401을 돌려주고 테스트가 깨진다.
 * - POST /brit/operations       : CREDIT·DEBIT 실행 (exchangeId 기준 멱등 원장)
 * - GET  /brit/operations/:id   : 처리 결과 조회
 * - POST /webhooks/brit         : 결과 Webhook 수신 (eventId 기준 중복 제거)
 */

export const FAKE_PARTNER_WEBHOOK_PATH = '/webhooks/brit';
const OPERATIONS_PATH = '/brit/operations';
const MAX_TIMESTAMP_SKEW_SEC = 300;

/**
 * 업체 Operations 응답 방식.
 * - SUCCEEDED · FAILED: 처리하고 결과를 그대로 돌려준다.
 * - APPLY_THEN_500: 업체 원장에는 반영했지만 응답은 500 (Brit 입장에서는 결과 모름).
 * - APPLY_THEN_DROP: 반영 후 응답 없이 연결을 끊는다 (네트워크 단절 흉내).
 */
export type FakeOperationsMode =
  'SUCCEEDED' | 'FAILED' | 'APPLY_THEN_500' | 'APPLY_THEN_DROP';

export type FakePartnerLedgerRow = {
  exchangeId: string;
  operation: string;
  amount: string;
  partnerUserKey: string;
  status: 'SUCCEEDED' | 'FAILED';
  partnerTransactionId: string | null;
  /** 같은 exchangeId로 받은 POST 수. 2 이상이면 Brit이 변경 요청을 다시 보낸 것 */
  postCount: number;
};

export type FakeOperationsRequest = {
  method: string;
  path: string;
  signatureValid: boolean;
  body: Record<string, unknown> | null;
};

export type FakeWebhookReceipt = {
  eventId: string;
  signatureValid: boolean;
  /** 2xx로 받았는지 (일부러 실패시킨 요청은 false) */
  accepted: boolean;
  body: Record<string, unknown>;
};

export class FakePartnerServer {
  opsMode: FakeOperationsMode = 'SUCCEEDED';
  /** 앞으로 들어올 Webhook 중 실패(503)로 돌려줄 개수 */
  webhookFailuresRemaining = 0;

  readonly ledger = new Map<string, FakePartnerLedgerRow>();
  readonly opsRequests: FakeOperationsRequest[] = [];
  readonly webhooks: FakeWebhookReceipt[] = [];

  private server: Server | null = null;
  private port = 0;

  constructor(
    readonly operationsSecret: string,
    readonly webhookSecret: string,
  ) {}

  get baseUrl(): string {
    return `http://127.0.0.1:${this.port}`;
  }

  get webhookUrl(): string {
    return `${this.baseUrl}${FAKE_PARTNER_WEBHOOK_PATH}`;
  }

  async start(): Promise<void> {
    this.server = createServer((req, res) => {
      void this.handle(req, res);
    });
    await new Promise<void>((resolve) => {
      this.server!.listen(0, '127.0.0.1', resolve);
    });
    this.port = (this.server.address() as AddressInfo).port;
  }

  async stop(): Promise<void> {
    if (!this.server) return;
    const server = this.server;
    this.server = null;
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  /** 테스트 사이에 상태만 비운다 (서버는 계속 띄워 둔다). */
  reset(): void {
    this.opsMode = 'SUCCEEDED';
    this.webhookFailuresRemaining = 0;
    this.ledger.clear();
    this.opsRequests.length = 0;
    this.webhooks.length = 0;
  }

  /** 업체가 중복 없이 처리한 Webhook (eventId 기준) */
  acceptedWebhookEventIds(): string[] {
    return [
      ...new Set(this.webhooks.filter((w) => w.accepted).map((w) => w.eventId)),
    ];
  }

  private async handle(
    req: IncomingMessage,
    res: ServerResponse,
  ): Promise<void> {
    const rawBody = await readBody(req);
    const url = req.url ?? '/';
    const method = (req.method ?? 'GET').toUpperCase();

    if (method === 'POST' && url === FAKE_PARTNER_WEBHOOK_PATH) {
      this.handleWebhook(req, res, rawBody);
      return;
    }
    if (url === OPERATIONS_PATH || url.startsWith(`${OPERATIONS_PATH}/`)) {
      this.handleOperations(req, res, method, url, rawBody);
      return;
    }
    sendJson(res, 404, { message: 'not found' });
  }

  private handleOperations(
    req: IncomingMessage,
    res: ServerResponse,
    method: string,
    pathWithQuery: string,
    rawBody: string,
  ): void {
    const signatureValid = this.verifyOperationsSignature(
      req,
      method,
      pathWithQuery,
      rawBody,
    );
    const body = parseJson(rawBody);
    this.opsRequests.push({
      method,
      path: pathWithQuery,
      signatureValid,
      body,
    });
    if (!signatureValid) {
      sendJson(res, 401, { message: 'invalid signature' });
      return;
    }

    if (method === 'GET') {
      const exchangeId = decodeURIComponent(
        pathWithQuery.slice(OPERATIONS_PATH.length + 1).split('?')[0],
      );
      const row = this.ledger.get(exchangeId);
      sendJson(
        res,
        200,
        row
          ? {
              exchangeId,
              status: row.status,
              partnerTransactionId: row.partnerTransactionId,
            }
          : { exchangeId, status: 'NOT_FOUND', partnerTransactionId: null },
      );
      return;
    }

    if (method !== 'POST' || !body || typeof body.exchangeId !== 'string') {
      sendJson(res, 400, { message: 'bad request' });
      return;
    }

    const row = this.applyOnce(body);
    if (this.opsMode === 'APPLY_THEN_500') {
      sendJson(res, 500, { message: 'internal error after apply' });
      return;
    }
    if (this.opsMode === 'APPLY_THEN_DROP') {
      req.socket.destroy();
      return;
    }
    sendJson(res, 200, {
      exchangeId: row.exchangeId,
      status: row.status,
      partnerTransactionId: row.partnerTransactionId,
    });
  }

  /** 업체 쪽 멱등: 같은 exchangeId는 처음 결과를 그대로 돌려준다. */
  private applyOnce(body: Record<string, unknown>): FakePartnerLedgerRow {
    const exchangeId = String(body.exchangeId);
    const existing = this.ledger.get(exchangeId);
    if (existing) {
      existing.postCount += 1;
      return existing;
    }
    const failed = this.opsMode === 'FAILED';
    const row: FakePartnerLedgerRow = {
      exchangeId,
      operation: textField(body.operation),
      amount: textField(body.amount),
      partnerUserKey: textField(body.partnerUserKey),
      status: failed ? 'FAILED' : 'SUCCEEDED',
      partnerTransactionId: failed
        ? null
        : `ptx-sbx-${randomUUID().slice(0, 8)}`,
      postCount: 1,
    };
    this.ledger.set(exchangeId, row);
    return row;
  }

  private handleWebhook(
    req: IncomingMessage,
    res: ServerResponse,
    rawBody: string,
  ): void {
    const timestamp = headerValue(req, 'x-brit-timestamp');
    const signature = headerValue(req, 'x-brit-signature');
    const previous = headerValue(req, 'x-brit-signature-previous');
    const eventId = headerValue(req, 'x-brit-event-id') ?? '';
    const signatureValid =
      isFreshTimestamp(timestamp) &&
      [signature, previous].some(
        (candidate) =>
          candidate != null &&
          safeEqualHex(
            candidate,
            hmacHex(this.webhookSecret, `${timestamp}.${rawBody}`),
          ),
      );
    const body = parseJson(rawBody) ?? {};

    if (!signatureValid) {
      this.webhooks.push({ eventId, signatureValid, accepted: false, body });
      sendJson(res, 401, { message: 'invalid signature' });
      return;
    }
    if (this.webhookFailuresRemaining > 0) {
      this.webhookFailuresRemaining -= 1;
      this.webhooks.push({ eventId, signatureValid, accepted: false, body });
      sendJson(res, 503, { message: 'temporarily unavailable' });
      return;
    }
    this.webhooks.push({ eventId, signatureValid, accepted: true, body });
    sendJson(res, 200, { received: true });
  }

  private verifyOperationsSignature(
    req: IncomingMessage,
    method: string,
    pathWithQuery: string,
    rawBody: string,
  ): boolean {
    const timestamp = headerValue(req, 'x-brit-timestamp');
    const requestId = headerValue(req, 'x-brit-request-id');
    const keyId = headerValue(req, 'x-brit-key-id');
    const signature = headerValue(req, 'x-brit-signature');
    if (!timestamp || !requestId || !keyId || !signature) {
      return false;
    }
    if (!isFreshTimestamp(timestamp)) {
      return false;
    }
    const canonical = [
      method,
      pathWithQuery,
      timestamp,
      requestId,
      createHash('sha256').update(rawBody, 'utf8').digest('hex'),
    ].join('\n');
    return safeEqualHex(signature, hmacHex(this.operationsSecret, canonical));
  }
}

function textField(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number') return String(value);
  return '';
}

function hmacHex(secret: string, payload: string): string {
  return createHmac('sha256', secret).update(payload, 'utf8').digest('hex');
}

function safeEqualHex(a: string, b: string): boolean {
  const left = Buffer.from(a, 'utf8');
  const right = Buffer.from(b, 'utf8');
  return left.length === right.length && timingSafeEqual(left, right);
}

function isFreshTimestamp(raw: string | undefined): boolean {
  const sec = Number(raw);
  if (!Number.isFinite(sec)) return false;
  return Math.abs(Date.now() / 1000 - sec) <= MAX_TIMESTAMP_SKEW_SEC;
}

function headerValue(req: IncomingMessage, name: string): string | undefined {
  const raw = req.headers[name];
  return Array.isArray(raw) ? raw[0] : raw;
}

function parseJson(raw: string): Record<string, unknown> | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}
