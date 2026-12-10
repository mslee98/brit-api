import { PartnerClientEnvironment } from '../domain/enums/partner-client-environment.enum';
import { signWebhookPayload } from './partner-webhook-hmac.util';
import {
  PartnerWebhookSendErrorCode,
  describeWebhookSendResult,
  sendSignedPartnerWebhook,
  webhookSendLastError,
} from './partner-webhook-send.util';

type FetchInit = RequestInit & { headers: Record<string, string> };

function response(status: number, init?: { location?: string; body?: string }) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: {
      get: (name: string) =>
        name === 'location' ? (init?.location ?? null) : null,
    },
    text: () => Promise.resolve(init?.body ?? ''),
  };
}

describe('sendSignedPartnerWebhook (Webhook 전송)', () => {
  const keys = {
    current: { keyId: 'key-new', secret: 'new-secret' },
    previous: null,
  };
  const rawBody = '{"eventId":"evt-1"}';
  let fetchMock: jest.Mock;

  beforeEach(() => {
    fetchMock = jest.fn().mockResolvedValue(response(200));
    global.fetch = fetchMock;
  });

  it('성공: 현재 키로 서명하고 리다이렉트는 따라가지 않도록(manual) 보낸다', async () => {
    const result = await sendSignedPartnerWebhook({
      destinationUrl: 'https://shop.example/hooks',
      environment: PartnerClientEnvironment.PRODUCTION,
      keys,
      eventId: 'evt-1',
      rawBody,
    });

    const [, init] = fetchMock.mock.calls[0] as [string, FetchInit];
    expect(init.redirect).toBe('manual');
    expect(init.headers['X-Brit-Signature']).toBe(
      signWebhookPayload(
        'new-secret',
        init.headers['X-Brit-Timestamp'],
        rawBody,
      ),
    );
    expect(init.headers['X-Brit-Signature-Previous']).toBeUndefined();
    expect(result).toMatchObject({
      ok: true,
      httpStatus: 200,
      errorCode: null,
    });
    expect(describeWebhookSendResult(result)).toContain(
      '알림을 받을 준비가 됐어요',
    );
  });

  it('키 회전 유예 중이면 이전 키 서명도 함께 보낸다', async () => {
    const result = await sendSignedPartnerWebhook({
      destinationUrl: 'https://shop.example/hooks',
      environment: PartnerClientEnvironment.PRODUCTION,
      keys: { ...keys, previous: { keyId: 'key-old', secret: 'old-secret' } },
      eventId: 'evt-1',
      rawBody,
    });

    const [, init] = fetchMock.mock.calls[0] as [string, FetchInit];
    expect(init.headers['X-Brit-Key-Id-Previous']).toBe('key-old');
    expect(init.headers['X-Brit-Signature-Previous']).toBe(
      signWebhookPayload(
        'old-secret',
        init.headers['X-Brit-Timestamp'],
        rawBody,
      ),
    );
    expect(result.sentPreviousSignature).toBe(true);
  });

  it('도메인 이전으로 301이 오면 실패로 보고 Location을 알려 준다', async () => {
    fetchMock.mockResolvedValue(
      response(301, { location: 'https://www.shop.example/hooks' }),
    );

    const result = await sendSignedPartnerWebhook({
      destinationUrl: 'https://shop.example/hooks',
      environment: PartnerClientEnvironment.PRODUCTION,
      keys,
      eventId: 'evt-1',
      rawBody,
    });

    expect(result.errorCode).toBe(
      PartnerWebhookSendErrorCode.REDIRECT_NOT_ALLOWED,
    );
    expect(webhookSendLastError(result)).toBe(
      'WEBHOOK_REDIRECT_NOT_ALLOWED:HTTP_301->https://www.shop.example/hooks',
    );
    expect(describeWebhookSendResult(result)).toContain(
      'https://www.shop.example/hooks로 리다이렉트했어요',
    );
  });

  it('보내기 직전 URL 검사: 운영 Client의 http·사설 주소는 호출하지 않는다', async () => {
    const result = await sendSignedPartnerWebhook({
      destinationUrl: 'http://10.0.0.5/hooks',
      environment: PartnerClientEnvironment.PRODUCTION,
      keys,
      eventId: 'evt-1',
      rawBody,
    });

    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.errorCode).toBe(PartnerWebhookSendErrorCode.URL_UNSAFE);
  });

  it('401이면 서명 키 확인을, 그 외 HTTP 오류는 기존 lastError 형식을 쓴다', async () => {
    fetchMock.mockResolvedValue(response(401, { body: 'bad signature' }));
    const unauthorized = await sendSignedPartnerWebhook({
      destinationUrl: 'https://shop.example/hooks',
      environment: PartnerClientEnvironment.PRODUCTION,
      keys,
      eventId: 'evt-1',
      rawBody,
    });
    expect(describeWebhookSendResult(unauthorized)).toContain(
      '서명을 거절했어요',
    );
    expect(webhookSendLastError(unauthorized)).toBe('HTTP_401:bad signature');
  });

  it('네트워크 오류는 TRANSPORT_ERROR로 돌려준다', async () => {
    fetchMock.mockRejectedValue(new TypeError('fetch failed'));
    const result = await sendSignedPartnerWebhook({
      destinationUrl: 'https://shop.example/hooks',
      environment: PartnerClientEnvironment.PRODUCTION,
      keys,
      eventId: 'evt-1',
      rawBody,
    });
    expect(result.errorCode).toBe(PartnerWebhookSendErrorCode.TRANSPORT_ERROR);
    expect(describeWebhookSendResult(result)).toContain('연결하지 못했어요');
  });
});
