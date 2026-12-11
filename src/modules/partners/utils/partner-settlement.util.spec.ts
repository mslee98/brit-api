import {
  buildSettlementNumber,
  hashSettlementDepositRequest,
  normalizeTxHash,
  usdtToKrw,
} from './partner-settlement.util';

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

describe('normalizeTxHash', () => {
  it('0x를 떼고 소문자로 맞춘다 — 같은 전송은 한 가지 형태', () => {
    const hash = 'AB'.repeat(32);
    expect(normalizeTxHash(`0x${hash}`)).toBe('ab'.repeat(32));
    expect(normalizeTxHash(hash)).toBe('ab'.repeat(32));
  });
});

describe('hashSettlementDepositRequest', () => {
  const base = {
    partnerId: 'p-1',
    method: 'USDT',
    krwAmount: '140000',
    network: 'TRON_TRC20',
    txHash: 'ab'.repeat(32),
    eventIndex: 0,
    assetAmount: '100',
    fromAddress: 'TFrom',
    toAddress: 'TTo',
    exchangeRate: '1400',
    depositorName: null,
    bankTransactionId: null,
    depositedAt: new Date('2026-12-10T03:00:00.000Z'),
    memo: null,
    allocations: [
      { statementId: 'b', krwAmount: '40000' },
      { statementId: 'a', krwAmount: '100000' },
    ],
  };

  it('배분 순서가 달라도 같은 내용이면 같은 값', () => {
    expect(
      hashSettlementDepositRequest({
        ...base,
        allocations: [...base.allocations].reverse(),
      }),
    ).toBe(hashSettlementDepositRequest(base));
  });

  it('금액·TXID·배분이 다르면 다른 값', () => {
    const hash = hashSettlementDepositRequest(base);
    expect(
      hashSettlementDepositRequest({ ...base, krwAmount: '150000' }),
    ).not.toBe(hash);
    expect(
      hashSettlementDepositRequest({ ...base, txHash: 'cd'.repeat(32) }),
    ).not.toBe(hash);
    expect(
      hashSettlementDepositRequest({
        ...base,
        allocations: base.allocations.slice(1),
      }),
    ).not.toBe(hash);
  });
});
