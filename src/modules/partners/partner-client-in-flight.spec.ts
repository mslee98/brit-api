import { PartnerClientInFlightResponseDto } from './dto/partner-client-response.dto';

const EMPTY_COUNTS = {
  partnerClientId: 'client-1',
  checkedAt: new Date('2026-12-10T00:00:00.000Z'),
  inFlightExchangeCount: 0,
  reconciliationRequiredCount: 0,
  processingPaymentIntentCount: 0,
  pendingWebhookDeliveryCount: 0,
  failedWebhookDeliveryCount: 0,
};

describe('PartnerClientInFlightResponseDto.from', () => {
  it('모든 수가 0이면 전환 가능하고 안내가 없다', () => {
    const dto = PartnerClientInFlightResponseDto.from(EMPTY_COUNTS);

    expect(dto.readyToSwitchOperations).toBe(true);
    expect(dto.notices).toEqual([]);
    expect(dto.message).toContain('바꿔도 돼요');
    expect(dto.checkedAt).toBe('2026-12-10T00:00:00.000Z');
  });

  it.each([
    ['inFlightExchangeCount', '업체 응답을 기다리는 거래가 2건'],
    ['processingPaymentIntentCount', '처리 중인 결제가 2건'],
    ['reconciliationRequiredCount', '수동 정산이 필요한 거래가 2건'],
  ] as const)('%s가 있으면 Operations 전환을 막는다', (field, notice) => {
    const dto = PartnerClientInFlightResponseDto.from({
      ...EMPTY_COUNTS,
      [field]: 2,
    });

    expect(dto.readyToSwitchOperations).toBe(false);
    expect(dto.notices).toHaveLength(1);
    expect(dto.notices[0]).toContain(notice);
  });

  it('Webhook 대기·실패는 안내만 하고 Operations 전환은 막지 않는다', () => {
    const dto = PartnerClientInFlightResponseDto.from({
      ...EMPTY_COUNTS,
      pendingWebhookDeliveryCount: 3,
      failedWebhookDeliveryCount: 1,
    });

    expect(dto.readyToSwitchOperations).toBe(true);
    expect(dto.notices).toHaveLength(2);
    expect(dto.notices[0]).toContain('새 주소로 옮겨 보내요');
    expect(dto.notices[1]).toContain('재전송');
  });
});
