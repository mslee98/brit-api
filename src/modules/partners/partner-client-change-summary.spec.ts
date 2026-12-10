import { PartnerClientProcessingModel } from './domain/enums/partner-client-processing-model.enum';
import { buildClientChangeSummary } from './partner-clients.service';

describe('buildClientChangeSummary (Client 수정 결과 요약)', () => {
  const base = {
    name: 'Shop Server',
    webhookUrl: 'https://old-shop.example/hooks',
    processingModel: PartnerClientProcessingModel.BRIT_OPERATIONS,
    operationsBaseUrl: 'https://old-shop.example/ops',
    scopes: ['EXCHANGE_CHARGE'],
    origins: ['https://old-shop.example'],
  };
  const noRetarget = { redirected: 0, skipped: 0 };

  it('도메인 이전(Origin·Webhook·Operations URL 변경)이면 바뀐 필드와 이관 건수를 안내한다', () => {
    const summary = buildClientChangeSummary({
      before: base,
      after: {
        ...base,
        webhookUrl: 'https://new-shop.example/hooks',
        operationsBaseUrl: 'https://new-shop.example/ops',
        origins: ['https://new-shop.example'],
      },
      webhookRetarget: { redirected: 3, skipped: 0 },
      issuedOperationsSigningSecret: false,
      issuedWebhookSecret: false,
    });

    expect(summary.changedFields).toEqual([
      'webhookUrl',
      'operationsBaseUrl',
      'origins',
    ]);
    expect(summary.webhookDeliveriesRedirected).toBe(3);
    expect(summary.notices).toEqual(
      expect.arrayContaining([
        expect.stringContaining('Webhook 3건을 새 주소로'),
        expect.stringContaining('Operations URL을 바꿨어요'),
        expect.stringContaining('허용 Origin을 바꿨어요'),
      ]),
    );
  });

  it('Origin 순서만 바뀌면 변경으로 보지 않고 "바뀐 값이 없어요"를 준다', () => {
    const summary = buildClientChangeSummary({
      before: { ...base, origins: ['https://a.example', 'https://b.example'] },
      after: { ...base, origins: ['https://b.example', 'https://a.example'] },
      webhookRetarget: noRetarget,
      issuedOperationsSigningSecret: false,
      issuedWebhookSecret: false,
    });

    expect(summary.changedFields).toEqual([]);
    expect(summary.notices).toEqual(['바뀐 값이 없어요.']);
  });

  it('Webhook URL을 지우면 멈춘 대기 건수를 알려 준다', () => {
    const summary = buildClientChangeSummary({
      before: base,
      after: { ...base, webhookUrl: null },
      webhookRetarget: { redirected: 0, skipped: 2 },
      issuedOperationsSigningSecret: false,
      issuedWebhookSecret: false,
    });

    expect(summary.webhookDeliveriesSkipped).toBe(2);
    expect(summary.notices).toEqual(
      expect.arrayContaining([expect.stringContaining('2건 전송을 멈췄어요')]),
    );
  });

  it('새 키를 발급하면 issuedSecrets와 즉시 반영 안내를 포함한다', () => {
    const summary = buildClientChangeSummary({
      before: base,
      after: base,
      webhookRetarget: noRetarget,
      issuedOperationsSigningSecret: true,
      issuedWebhookSecret: true,
    });

    expect(summary.issuedSecrets).toEqual([
      'OPERATIONS_SIGNING_SECRET',
      'WEBHOOK_SECRET',
    ]);
    expect(summary.notices).not.toContain('바뀐 값이 없어요.');
  });
});
