import { ConfigService } from '@nestjs/config';

import { PartnerClientEnvironment } from '../domain/enums/partner-client-environment.enum';
import { PartnerExchangeStatus } from '../domain/enums/partner-exchange-status.enum';
import { PartnerExchangeType } from '../domain/enums/partner-exchange-type.enum';
import { PartnerExternalResultStatus } from '../domain/enums/partner-external-result-status.enum';
import { PartnerPaymentIntentStatus } from '../domain/enums/partner-payment-intent-status.enum';

export const OUTBOUND_MUTATION_PAUSED_ENV = 'PARTNER_OUTBOUND_MUTATION_PAUSED';
export const OUTBOUND_MUTATION_PAUSED_REASON = 'OUTBOUND_MUTATION_PAUSED';

/**
 * Production CHARGE/REDEEM 게이트 (merchant.md §8.9).
 *
 * Gate 1·2 (신규 Intent/PIN): `isPartnerExchangeStartAllowed` + 긴급중단.
 * Gate 3 (이미 Hold된 CREDIT/DEBIT): 출시 플래그 재검사 없음 —
 * `evaluatePartnerOperationExecutable` + `isOutboundMutationPaused`.
 *
 * STATUS·settle·Webhook 복구는 출시 플래그와 독립.
 */
export function isEnvFlagEnabled(
  config: ConfigService,
  key: string,
): boolean {
  const raw = config.get<string>(key)?.trim().toLowerCase();
  return raw === '1' || raw === 'true' || raw === 'yes';
}

export function productionExchangeFlagKey(
  exchangeType: PartnerExchangeType,
): 'PARTNER_PRODUCTION_CHARGE_ENABLED' | 'PARTNER_PRODUCTION_REDEEM_ENABLED' {
  return exchangeType === PartnerExchangeType.REDEEM
    ? 'PARTNER_PRODUCTION_REDEEM_ENABLED'
    : 'PARTNER_PRODUCTION_CHARGE_ENABLED';
}

/** 신규 Intent create / PIN authorize 허용 (Sandbox 항상, Production은 타입별 플래그) */
export function isPartnerExchangeStartAllowed(
  environment: PartnerClientEnvironment | null | undefined,
  exchangeType: PartnerExchangeType,
  config: ConfigService,
): boolean {
  if (environment === PartnerClientEnvironment.SANDBOX) {
    return true;
  }
  if (environment !== PartnerClientEnvironment.PRODUCTION) {
    return false;
  }
  return isEnvFlagEnabled(config, productionExchangeFlagKey(exchangeType));
}

/** 외부 자산 변경(CREDIT/DEBIT) 긴급 중단 — 출시 플래그와 별개 */
export function isOutboundMutationPaused(config: ConfigService): boolean {
  return isEnvFlagEnabled(config, OUTBOUND_MUTATION_PAUSED_ENV);
}

export type PartnerOperationExecutableInput = {
  exchange: {
    id: string;
    partnerId: string;
    partnerClientId: string | null;
    exchangeType: PartnerExchangeType;
    status: PartnerExchangeStatus;
    externalResultStatus: PartnerExternalResultStatus;
  };
  intent: {
    partnerExchangeId: string | null;
    partnerId: string;
    partnerClientId: string;
    authorizedUserId: string | null;
    authorizedAt: Date | null;
    status: PartnerPaymentIntentStatus;
  } | null;
  client: {
    id: string;
    partnerId: string;
  };
  operation: 'CREDIT' | 'DEBIT';
};

export type PartnerOperationExecutableResult =
  | { ok: true }
  | { ok: false; reason: string };

/**
 * Gate 3: 이미 Hold된 Exchange의 CREDIT/DEBIT 실행 자격.
 * 출시 플래그는 검사하지 않는다. ASSET_LOCKED만으로 통과하지 않는다.
 */
export function evaluatePartnerOperationExecutable(
  input: PartnerOperationExecutableInput,
): PartnerOperationExecutableResult {
  const { exchange, intent, client, operation } = input;

  const expectedType =
    operation === 'CREDIT'
      ? PartnerExchangeType.CHARGE
      : PartnerExchangeType.REDEEM;
  if (exchange.exchangeType !== expectedType) {
    return { ok: false, reason: 'EXCHANGE_TYPE_MISMATCH' };
  }

  if (
    exchange.status !== PartnerExchangeStatus.ASSET_LOCKED ||
    exchange.externalResultStatus !== PartnerExternalResultStatus.NOT_REQUESTED
  ) {
    return { ok: false, reason: 'NOT_ELIGIBLE' };
  }

  if (!exchange.partnerClientId || exchange.partnerClientId !== client.id) {
    return { ok: false, reason: 'CLIENT_MISMATCH' };
  }
  if (client.partnerId !== exchange.partnerId) {
    return { ok: false, reason: 'PARTNER_MISMATCH' };
  }

  if (!intent) {
    return { ok: false, reason: 'INTENT_NOT_LINKED' };
  }
  if (intent.partnerExchangeId !== exchange.id) {
    return { ok: false, reason: 'INTENT_NOT_LINKED' };
  }
  if (
    intent.partnerId !== exchange.partnerId ||
    intent.partnerClientId !== exchange.partnerClientId
  ) {
    return { ok: false, reason: 'INTENT_OWNERSHIP_MISMATCH' };
  }
  if (!intent.authorizedUserId || !intent.authorizedAt) {
    return { ok: false, reason: 'NOT_AUTHORIZED' };
  }
  if (intent.status !== PartnerPaymentIntentStatus.PAYMENT_PROCESSING) {
    return { ok: false, reason: 'INTENT_NOT_PROCESSING' };
  }

  return { ok: true };
}
