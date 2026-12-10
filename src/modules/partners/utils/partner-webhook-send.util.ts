import {
  BRIT_PREVIOUS_KEY_ID_HEADER,
  BRIT_PREVIOUS_SIGNATURE_HEADER,
} from '../domain/constants/partner-secret-rotation.constants';
import { PartnerClientEnvironment } from '../domain/enums/partner-client-environment.enum';
import type { PartnerSigningKeys } from './partner-signing-keys.util';
import { signWebhookPayload } from './partner-webhook-hmac.util';
import { assertSafeWebhookUrl } from './partner-webhook-url.util';

export const WEBHOOK_TIMESTAMP_HEADER = 'X-Brit-Timestamp';
export const WEBHOOK_SIGNATURE_HEADER = 'X-Brit-Signature';
export const WEBHOOK_KEY_ID_HEADER = 'X-Brit-Key-Id';
export const WEBHOOK_EVENT_ID_HEADER = 'X-Brit-Event-Id';
export const WEBHOOK_SEND_TIMEOUT_MS = 8_000;

/** 전송 실패 원인. 운영 화면·lastError에 그대로 쓴다. */
export enum PartnerWebhookSendErrorCode {
  URL_UNSAFE = 'WEBHOOK_URL_UNSAFE',
  REDIRECT_NOT_ALLOWED = 'WEBHOOK_REDIRECT_NOT_ALLOWED',
  HTTP_ERROR = 'WEBHOOK_HTTP_ERROR',
  TIMEOUT = 'WEBHOOK_TIMEOUT',
  TRANSPORT_ERROR = 'WEBHOOK_TRANSPORT_ERROR',
}

export type PartnerWebhookSendResult = {
  ok: boolean;
  httpStatus: number | null;
  errorCode: PartnerWebhookSendErrorCode | null;
  /** 원인 상세 (리다이렉트 Location, 네트워크 오류 메시지 등) */
  errorDetail: string | null;
  responseSnippet: string | null;
  durationMs: number;
  /** 회전 유예 중이라 이전 키 서명도 함께 보냈는지 */
  sentPreviousSignature: boolean;
};

/**
 * 서명한 Webhook 한 건을 보낸다. 원장·Delivery 상태는 바꾸지 않는다.
 * - 보내기 직전에 URL 안전성을 다시 검사한다 (저장 후 규칙이 바뀌었거나 데이터가 직접 수정된 경우 대비).
 * - 리다이렉트는 따라가지 않는다 (SSRF·도메인 이전 누락을 드러내기 위함).
 * - 회전 유예 중이면 이전 키 서명을 `X-Brit-Signature-Previous`로 함께 보낸다.
 */
export async function sendSignedPartnerWebhook(input: {
  destinationUrl: string;
  environment: PartnerClientEnvironment;
  keys: PartnerSigningKeys;
  eventId: string;
  rawBody: string;
  timeoutMs?: number;
}): Promise<PartnerWebhookSendResult> {
  const startedAt = Date.now();
  const base = {
    sentPreviousSignature: false,
    responseSnippet: null,
  };

  try {
    assertSafeWebhookUrl(input.destinationUrl, input.environment);
  } catch (error) {
    return {
      ...base,
      ok: false,
      httpStatus: null,
      errorCode: PartnerWebhookSendErrorCode.URL_UNSAFE,
      errorDetail: error instanceof Error ? error.message : String(error),
      durationMs: 0,
    };
  }

  const timestamp = String(Math.floor(Date.now() / 1000));
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    [WEBHOOK_TIMESTAMP_HEADER]: timestamp,
    [WEBHOOK_SIGNATURE_HEADER]: signWebhookPayload(
      input.keys.current.secret,
      timestamp,
      input.rawBody,
    ),
    [WEBHOOK_KEY_ID_HEADER]: input.keys.current.keyId,
    [WEBHOOK_EVENT_ID_HEADER]: input.eventId,
  };
  if (input.keys.previous) {
    headers[BRIT_PREVIOUS_SIGNATURE_HEADER] = signWebhookPayload(
      input.keys.previous.secret,
      timestamp,
      input.rawBody,
    );
    headers[BRIT_PREVIOUS_KEY_ID_HEADER] = input.keys.previous.keyId;
  }
  const sentPreviousSignature = Boolean(input.keys.previous);

  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(),
    input.timeoutMs ?? WEBHOOK_SEND_TIMEOUT_MS,
  );
  try {
    const response = await fetch(input.destinationUrl, {
      method: 'POST',
      headers,
      body: input.rawBody,
      signal: controller.signal,
      redirect: 'manual',
    });
    const durationMs = Date.now() - startedAt;

    if (response.status >= 300 && response.status < 400) {
      return {
        ok: false,
        httpStatus: response.status,
        errorCode: PartnerWebhookSendErrorCode.REDIRECT_NOT_ALLOWED,
        errorDetail: response.headers.get('location'),
        responseSnippet: null,
        durationMs,
        sentPreviousSignature,
      };
    }
    if (response.ok) {
      return {
        ok: true,
        httpStatus: response.status,
        errorCode: null,
        errorDetail: null,
        responseSnippet: null,
        durationMs,
        sentPreviousSignature,
      };
    }
    const snippet = (await response.text()).slice(0, 200);
    return {
      ok: false,
      httpStatus: response.status,
      errorCode: PartnerWebhookSendErrorCode.HTTP_ERROR,
      errorDetail: null,
      responseSnippet: snippet || null,
      durationMs,
      sentPreviousSignature,
    };
  } catch (error) {
    const aborted = controller.signal.aborted;
    return {
      ok: false,
      httpStatus: null,
      errorCode: aborted
        ? PartnerWebhookSendErrorCode.TIMEOUT
        : PartnerWebhookSendErrorCode.TRANSPORT_ERROR,
      errorDetail: error instanceof Error ? error.message : String(error),
      responseSnippet: null,
      durationMs: Date.now() - startedAt,
      sentPreviousSignature,
    };
  } finally {
    clearTimeout(timer);
  }
}

/** Delivery.lastError에 남길 한 줄 요약. 기존 `HTTP_502:본문` 형식을 유지한다. */
export function webhookSendLastError(result: PartnerWebhookSendResult): string {
  switch (result.errorCode) {
    case PartnerWebhookSendErrorCode.HTTP_ERROR:
      return `HTTP_${result.httpStatus}:${result.responseSnippet ?? ''}`;
    case PartnerWebhookSendErrorCode.REDIRECT_NOT_ALLOWED:
      return `${result.errorCode}:HTTP_${result.httpStatus}->${result.errorDetail ?? '?'}`;
    case null:
      return '';
    default:
      return `${result.errorCode}:${result.errorDetail ?? ''}`;
  }
}

/** 운영자·업체가 바로 이해할 수 있는 결과 설명 (해요체) */
export function describeWebhookSendResult(
  result: PartnerWebhookSendResult,
): string {
  const tail = result.sentPreviousSignature
    ? ' 키 회전 유예 중이라 이전 키 서명(X-Brit-Signature-Previous)도 함께 보냈어요.'
    : '';
  switch (result.errorCode) {
    case null:
      return `업체 서버가 ${result.httpStatus}로 응답했어요. 알림을 받을 준비가 됐어요.${tail}`;
    case PartnerWebhookSendErrorCode.URL_UNSAFE:
      return '알림 URL이 허용되지 않는 주소예요. 운영은 https 공인 주소만, 테스트는 http·localhost도 쓸 수 있어요.';
    case PartnerWebhookSendErrorCode.REDIRECT_NOT_ALLOWED:
      return `업체 서버가 ${result.errorDetail ?? '다른 주소'}로 리다이렉트했어요(${result.httpStatus}). 리다이렉트는 따라가지 않으니 알림 URL을 최종 주소로 바꿔 주세요.`;
    case PartnerWebhookSendErrorCode.HTTP_ERROR:
      if (result.httpStatus === 401 || result.httpStatus === 403) {
        return `업체 서버가 서명을 거절했어요(${result.httpStatus}). 업체 서버의 알림 서명 키가 Brit에서 발급한 키와 같은지 확인해 주세요.${tail}`;
      }
      return `업체 서버가 ${result.httpStatus}로 응답했어요. 2xx로 응답해야 전송 성공으로 봐요.`;
    case PartnerWebhookSendErrorCode.TIMEOUT:
      return `${Math.round(WEBHOOK_SEND_TIMEOUT_MS / 1000)}초 안에 응답이 없어요. 업체 서버가 알림을 받자마자 2xx로 응답하는지 확인해 주세요.`;
    case PartnerWebhookSendErrorCode.TRANSPORT_ERROR:
      return '업체 서버에 연결하지 못했어요. 도메인(DNS)·방화벽·TLS 인증서를 확인해 주세요.';
  }
}
