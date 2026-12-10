/**
 * TQ-3 HMAC Contract — client 헤더 · GET 빈 body · util 동일 canonical.
 */
import { createHash } from 'crypto';

import { PartnerOperationsClient } from './partner-operations.client';
import {
  buildOperationsCanonical,
  signOperationsRequest,
} from './utils/partner-operations-hmac.util';

describe('PartnerOperationsClient (TQ-3 Contract)', () => {
  const secret = 'contract-secret';
  const keyId = 'key-1';
  let fetchMock: jest.Mock;
  let client: PartnerOperationsClient;

  beforeEach(() => {
    fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({ status: 'PROCESSING', partnerTransactionId: null }),
    });
    global.fetch = fetchMock as unknown as typeof fetch;
    client = new PartnerOperationsClient();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('POST: X-Brit-* 헤더와 util 동일 canonical 서명을 보낸다', async () => {
    const rawBody = '{"exchangeId":"ex-1","operation":"CREDIT"}';
    await client.call({
      baseUrl: 'https://partner.example.com',
      method: 'POST',
      pathWithQuery: '/brit/operations',
      rawBody,
      signingSecret: secret,
      keyId,
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [
      string,
      RequestInit & { headers: Record<string, string> },
    ];
    expect(url).toBe('https://partner.example.com/brit/operations');
    expect(init.method).toBe('POST');
    expect(init.body).toBe(rawBody);

    const headers = init.headers;
    expect(headers['X-Brit-Key-Id']).toBe(keyId);
    expect(headers['X-Brit-Timestamp']).toMatch(/^\d+$/);
    expect(headers['X-Brit-Request-Id']).toMatch(
      /^[0-9a-f-]{36}$/i,
    );
    expect(headers['X-Brit-Signature']).toMatch(/^[0-9a-f]{64}$/i);

    const canonical = buildOperationsCanonical({
      method: 'POST',
      pathWithQuery: '/brit/operations',
      timestamp: headers['X-Brit-Timestamp'],
      requestId: headers['X-Brit-Request-Id'],
      rawBody,
    });
    expect(headers['X-Brit-Signature']).toBe(
      signOperationsRequest(secret, canonical),
    );
  });

  it('GET STATUS: rawBody 빈 문자열로 서명하고 body는 보내지 않는다', async () => {
    await client.call({
      baseUrl: 'https://partner.example.com/',
      method: 'GET',
      pathWithQuery: '/brit/operations/ex-1',
      rawBody: '',
      signingSecret: secret,
      keyId,
    });

    const [, init] = fetchMock.mock.calls[0] as [
      string,
      RequestInit & { headers: Record<string, string> },
    ];
    expect(init.method).toBe('GET');
    expect(init.body).toBeUndefined();

    const headers = init.headers;
    const emptyBodyHash = createHash('sha256').update('', 'utf8').digest('hex');
    const canonical = buildOperationsCanonical({
      method: 'GET',
      pathWithQuery: '/brit/operations/ex-1',
      timestamp: headers['X-Brit-Timestamp'],
      requestId: headers['X-Brit-Request-Id'],
      rawBody: '',
    });
    expect(canonical.split('\n')[4]).toBe(emptyBodyHash);
    expect(headers['X-Brit-Signature']).toBe(
      signOperationsRequest(secret, canonical),
    );
  });

  it('키 회전 유예 중이면 같은 canonical로 이전 키 서명을 X-Brit-Signature-Previous에 함께 보낸다', async () => {
    const rawBody = '{"exchangeId":"ex-1","operation":"CREDIT"}';
    await client.call({
      baseUrl: 'https://partner.example.com',
      method: 'POST',
      pathWithQuery: '/brit/operations',
      rawBody,
      signingSecret: secret,
      keyId,
      previousKey: { keyId: 'key-old', secret: 'old-secret' },
    });

    const [, init] = fetchMock.mock.calls[0] as [
      string,
      RequestInit & { headers: Record<string, string> },
    ];
    const headers = init.headers;
    const canonical = buildOperationsCanonical({
      method: 'POST',
      pathWithQuery: '/brit/operations',
      timestamp: headers['X-Brit-Timestamp'],
      requestId: headers['X-Brit-Request-Id'],
      rawBody,
    });
    expect(headers['X-Brit-Signature']).toBe(
      signOperationsRequest(secret, canonical),
    );
    expect(headers['X-Brit-Key-Id-Previous']).toBe('key-old');
    expect(headers['X-Brit-Signature-Previous']).toBe(
      signOperationsRequest('old-secret', canonical),
    );
  });

  it('이전 키가 없으면 Previous 헤더를 보내지 않는다', async () => {
    await client.call({
      baseUrl: 'https://partner.example.com',
      method: 'GET',
      pathWithQuery: '/brit/operations/ex-1',
      rawBody: '',
      signingSecret: secret,
      keyId,
      previousKey: null,
    });
    const [, init] = fetchMock.mock.calls[0] as [
      string,
      RequestInit & { headers: Record<string, string> },
    ];
    expect(init.headers['X-Brit-Signature-Previous']).toBeUndefined();
    expect(init.headers['X-Brit-Key-Id-Previous']).toBeUndefined();
  });
});
