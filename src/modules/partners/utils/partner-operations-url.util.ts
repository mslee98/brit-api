import { PartnerClientEnvironment } from '../domain/enums/partner-client-environment.enum';
import { isForbiddenProductionHost } from './partner-private-host.util';

/**
 * Operations base URL SSRF 가드.
 * SANDBOX만 http + localhost/사설 IP 허용. PRODUCTION은 https + 공인 호스트.
 */
export function assertSafeOperationsBaseUrl(
  raw: string,
  environment: PartnerClientEnvironment,
): URL {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new Error('INVALID_OPERATIONS_BASE_URL');
  }

  if (url.username || url.password) {
    throw new Error('OPERATIONS_URL_CREDENTIALS_FORBIDDEN');
  }

  if (environment === PartnerClientEnvironment.PRODUCTION) {
    if (url.protocol !== 'https:') {
      throw new Error('OPERATIONS_URL_HTTPS_REQUIRED');
    }
    if (isForbiddenProductionHost(url.hostname)) {
      throw new Error('OPERATIONS_URL_PRIVATE_HOST_FORBIDDEN');
    }
  } else {
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      throw new Error('OPERATIONS_URL_SCHEME_INVALID');
    }
  }

  return url;
}

export function operationsCreditPath(): string {
  return '/brit/operations';
}

export function operationsStatusPath(exchangeId: string): string {
  return `/brit/operations/${encodeURIComponent(exchangeId)}`;
}
