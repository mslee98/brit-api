import { buildSettlementNumber, usdtToKrw } from './partner-settlement.util';

describe('usdtToKrw', () => {
  it('수량 × 환율을 원 미만 버림으로 계산한다', () => {
    expect(usdtToKrw('85.12', '1410.5')).toBe('120061'); // 120061.76
    expect(usdtToKrw('100', '1400')).toBe('140000');
    expect(usdtToKrw('0.000001', '1400.9999')).toBe('0');
    expect(usdtToKrw('12345678.123456', '1399.1234')).toBe('17273127151');
  });
});

describe('buildSettlementNumber', () => {
  it('접두사-KST 날짜-6자리', () => {
    expect(
      buildSettlementNumber('PS', new Date('2026-12-10T15:30:00.000Z')),
    ).toMatch(/^PS-20261211-[0-9A-F]{6}$/);
  });
});
