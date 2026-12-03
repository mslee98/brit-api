import { ConfigService } from '@nestjs/config';

import { PartnerClientEnvironment } from '../domain/enums/partner-client-environment.enum';
import { PartnerExchangeStatus } from '../domain/enums/partner-exchange-status.enum';
import { PartnerExchangeType } from '../domain/enums/partner-exchange-type.enum';
import { PartnerExternalResultStatus } from '../domain/enums/partner-external-result-status.enum';
import { PartnerPaymentIntentStatus } from '../domain/enums/partner-payment-intent-status.enum';
import {
  evaluatePartnerOperationExecutable,
  isEnvFlagEnabled,
  isOutboundMutationPaused,
  isPartnerExchangeStartAllowed,
  OUTBOUND_MUTATION_PAUSED_ENV,
} from './partner-production-exchange-gate.util';

function configWith(map: Record<string, string | undefined>): ConfigService {
  return {
    get: (key: string) => map[key],
  } as ConfigService;
}

describe('partner-production-exchange-gate', () => {
  it('isEnvFlagEnabled는 1/true/yes만 허용한다', () => {
    expect(
      isEnvFlagEnabled(configWith({ K: 'true' }), 'K'),
    ).toBe(true);
    expect(isEnvFlagEnabled(configWith({ K: '1' }), 'K')).toBe(true);
    expect(isEnvFlagEnabled(configWith({ K: 'YES' }), 'K')).toBe(true);
    expect(isEnvFlagEnabled(configWith({ K: '0' }), 'K')).toBe(false);
    expect(isEnvFlagEnabled(configWith({}), 'K')).toBe(false);
  });

  it('Sandbox는 플래그 없이 허용한다', () => {
    const config = configWith({});
    expect(
      isPartnerExchangeStartAllowed(
        PartnerClientEnvironment.SANDBOX,
        PartnerExchangeType.CHARGE,
        config,
      ),
    ).toBe(true);
    expect(
      isPartnerExchangeStartAllowed(
        PartnerClientEnvironment.SANDBOX,
        PartnerExchangeType.REDEEM,
        config,
      ),
    ).toBe(true);
  });

  it('Production은 타입별 플래그가 켜져야 허용한다', () => {
    expect(
      isPartnerExchangeStartAllowed(
        PartnerClientEnvironment.PRODUCTION,
        PartnerExchangeType.CHARGE,
        configWith({}),
      ),
    ).toBe(false);

    expect(
      isPartnerExchangeStartAllowed(
        PartnerClientEnvironment.PRODUCTION,
        PartnerExchangeType.CHARGE,
        configWith({ PARTNER_PRODUCTION_CHARGE_ENABLED: 'true' }),
      ),
    ).toBe(true);

    expect(
      isPartnerExchangeStartAllowed(
        PartnerClientEnvironment.PRODUCTION,
        PartnerExchangeType.REDEEM,
        configWith({ PARTNER_PRODUCTION_CHARGE_ENABLED: 'true' }),
      ),
    ).toBe(false);

    expect(
      isPartnerExchangeStartAllowed(
        PartnerClientEnvironment.PRODUCTION,
        PartnerExchangeType.REDEEM,
        configWith({ PARTNER_PRODUCTION_REDEEM_ENABLED: '1' }),
      ),
    ).toBe(true);
  });

  it('isOutboundMutationPaused는 별도 env다', () => {
    expect(isOutboundMutationPaused(configWith({}))).toBe(false);
    expect(
      isOutboundMutationPaused(
        configWith({ [OUTBOUND_MUTATION_PAUSED_ENV]: 'true' }),
      ),
    ).toBe(true);
  });
});

describe('evaluatePartnerOperationExecutable', () => {
  const exchangeId = 'ex-1';
  const base = {
    exchange: {
      id: exchangeId,
      partnerId: 'p-1',
      partnerClientId: 'c-1',
      exchangeType: PartnerExchangeType.CHARGE,
      status: PartnerExchangeStatus.ASSET_LOCKED,
      externalResultStatus: PartnerExternalResultStatus.NOT_REQUESTED,
    },
    intent: {
      partnerExchangeId: exchangeId,
      partnerId: 'p-1',
      partnerClientId: 'c-1',
      authorizedUserId: 'u-1',
      authorizedAt: new Date(),
      status: PartnerPaymentIntentStatus.PAYMENT_PROCESSING,
    },
    client: { id: 'c-1', partnerId: 'p-1' },
    operation: 'CREDIT' as const,
  };

  it('정상 승인·Hold면 ok', () => {
    expect(evaluatePartnerOperationExecutable(base)).toEqual({ ok: true });
  });

  it('ASSET_LOCKED만으로는 부족 — Intent 없으면 거절', () => {
    expect(
      evaluatePartnerOperationExecutable({ ...base, intent: null }),
    ).toEqual({ ok: false, reason: 'INTENT_NOT_LINKED' });
  });

  it('승인 이력 없으면 NOT_AUTHORIZED', () => {
    expect(
      evaluatePartnerOperationExecutable({
        ...base,
        intent: { ...base.intent!, authorizedAt: null },
      }),
    ).toEqual({ ok: false, reason: 'NOT_AUTHORIZED' });
  });

  it('CHARGE에 DEBIT은 EXCHANGE_TYPE_MISMATCH', () => {
    expect(
      evaluatePartnerOperationExecutable({
        ...base,
        operation: 'DEBIT',
      }),
    ).toEqual({ ok: false, reason: 'EXCHANGE_TYPE_MISMATCH' });
  });

  it('출시 플래그와 무관 — Production OFF여도 구조만 맞으면 ok', () => {
    expect(evaluatePartnerOperationExecutable(base)).toEqual({ ok: true });
  });
});
