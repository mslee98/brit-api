import { PartnerClientEnvironment } from '../domain/enums/partner-client-environment.enum';
import { isForbiddenProductionHost } from './partner-private-host.util';
import { assertSafeOperationsBaseUrl } from './partner-operations-url.util';
import { assertSafeWebhookUrl } from './partner-webhook-url.util';

describe('isForbiddenProductionHost (B5)', () => {
  it.each([
    'localhost',
    '127.0.0.1',
    '10.0.0.1',
    '192.168.1.1',
    '172.16.0.1',
    '172.31.255.255',
    '169.254.169.254',
    '100.64.0.1',
    'metadata.google.internal',
    'foo.internal',
    'fe80::1',
    'fd12::1',
    '::ffff:127.0.0.1',
    '::ffff:169.254.169.254',
  ])('forbids %s', (host) => {
    expect(isForbiddenProductionHost(host)).toBe(true);
  });

  it.each(['example.com', 'hooks.partner.co', '8.8.8.8', '1.1.1.1'])(
    'allows %s',
    (host) => {
      expect(isForbiddenProductionHost(host)).toBe(false);
    },
  );
});

describe('assertSafeWebhookUrl production metadata', () => {
  it('rejects link-local metadata IP', () => {
    expect(() =>
      assertSafeWebhookUrl(
        'https://169.254.169.254/latest/meta-data/',
        PartnerClientEnvironment.PRODUCTION,
      ),
    ).toThrow('WEBHOOK_URL_PRIVATE_HOST_FORBIDDEN');
  });

  it('still allows public https', () => {
    const url = assertSafeWebhookUrl(
      'https://hooks.example.com/brit',
      PartnerClientEnvironment.PRODUCTION,
    );
    expect(url.hostname).toBe('hooks.example.com');
  });
});

describe('assertSafeOperationsBaseUrl production metadata', () => {
  it('rejects metadata hostname', () => {
    expect(() =>
      assertSafeOperationsBaseUrl(
        'https://metadata.google.internal/',
        PartnerClientEnvironment.PRODUCTION,
      ),
    ).toThrow('OPERATIONS_URL_PRIVATE_HOST_FORBIDDEN');
  });
});
