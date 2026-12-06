import { createHash } from 'crypto';

import {
  buildOperationsCanonical,
  hashOperationsRequestBody,
  signOperationsRequest,
  verifyOperationsSignature,
} from './partner-operations-hmac.util';

describe('partner-operations-hmac', () => {
  it('signs and verifies canonical payload', () => {
    const canonical = buildOperationsCanonical({
      method: 'POST',
      pathWithQuery: '/brit/operations',
      timestamp: '1700000000',
      requestId: 'req-1',
      rawBody: '{"exchangeId":"ex-1"}',
    });
    const secret = 'test-secret';
    const sig = signOperationsRequest(secret, canonical);
    expect(
      verifyOperationsSignature({
        secret,
        canonical,
        signatureHex: sig,
      }),
    ).toBe(true);
    expect(
      verifyOperationsSignature({
        secret,
        canonical,
        signatureHex: '00' + sig.slice(2),
      }),
    ).toBe(false);
  });

  it('고정 벡터: METHOD\\npath\\nts\\nrequestId\\nsha256(body) (TQ-3 Contract)', () => {
    const rawBody = '{"exchangeId":"ex-contract","operation":"CREDIT"}';
    const bodyHash = createHash('sha256').update(rawBody, 'utf8').digest('hex');
    const canonical = buildOperationsCanonical({
      method: 'post',
      pathWithQuery: '/brit/operations',
      timestamp: '1700000000',
      requestId: '11111111-2222-4333-8444-555555555555',
      rawBody,
    });

    expect(canonical).toBe(
      [
        'POST',
        '/brit/operations',
        '1700000000',
        '11111111-2222-4333-8444-555555555555',
        bodyHash,
      ].join('\n'),
    );
    expect(hashOperationsRequestBody(rawBody)).toBe(bodyHash);

    const sig = signOperationsRequest('contract-secret', canonical);
    expect(sig).toMatch(/^[0-9a-f]{64}$/);
    expect(
      verifyOperationsSignature({
        secret: 'contract-secret',
        canonical,
        signatureHex: sig,
      }),
    ).toBe(true);
  });

  it('GET 빈 body는 빈 문자열 sha256과 같다 (TQ-3 Contract)', () => {
    const emptyHash = createHash('sha256').update('', 'utf8').digest('hex');
    const canonical = buildOperationsCanonical({
      method: 'GET',
      pathWithQuery: '/brit/operations/ex-1',
      timestamp: '1700000001',
      requestId: 'req-status',
      rawBody: '',
    });
    expect(canonical.endsWith(`\n${emptyHash}`)).toBe(true);
  });
});
