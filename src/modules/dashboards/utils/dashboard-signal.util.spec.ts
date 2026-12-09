import { DashboardSignalLevel } from '../domain/enums/dashboard-signal-level.enum';
import { MEMBER_HEALTH_THRESHOLDS } from '../dashboard-thresholds';
import { evaluateSignalLevel } from './dashboard-signal.util';

const T = MEMBER_HEALTH_THRESHOLDS;

describe('evaluateSignalLevel', () => {
  it('값이 없으면(분모 0) OK', () => {
    expect(evaluateSignalLevel(null, 9000, T.MATCH_SUCCESS_RATE)).toBe(
      DashboardSignalLevel.OK,
    );
  });

  it('하한 — 매칭 성공률 70% 미만 주의, 50% 미만 위험, 경계값은 통과', () => {
    expect(evaluateSignalLevel(7000, null, T.MATCH_SUCCESS_RATE)).toBe(
      DashboardSignalLevel.OK,
    );
    expect(evaluateSignalLevel(6999, null, T.MATCH_SUCCESS_RATE)).toBe(
      DashboardSignalLevel.WARNING,
    );
    expect(evaluateSignalLevel(4999, null, T.MATCH_SUCCESS_RATE)).toBe(
      DashboardSignalLevel.CRITICAL,
    );
  });

  it('구간 — 수요/공급 0.5~2배 밖이면 주의', () => {
    expect(evaluateSignalLevel(4999, null, T.DEMAND_SUPPLY_RATIO)).toBe(
      DashboardSignalLevel.WARNING,
    );
    expect(evaluateSignalLevel(20000, null, T.DEMAND_SUPPLY_RATIO)).toBe(
      DashboardSignalLevel.OK,
    );
    expect(evaluateSignalLevel(20001, null, T.DEMAND_SUPPLY_RATIO)).toBe(
      DashboardSignalLevel.WARNING,
    );
  });

  it('직전 대비 — 거래 시간 중앙값이 직전의 1.5배를 넘으면 주의, 직전이 없으면 OK', () => {
    expect(evaluateSignalLevel(150, 100, T.TRADE_DURATION_MEDIAN)).toBe(
      DashboardSignalLevel.OK,
    );
    expect(evaluateSignalLevel(151, 100, T.TRADE_DURATION_MEDIAN)).toBe(
      DashboardSignalLevel.WARNING,
    );
    expect(evaluateSignalLevel(999, null, T.TRADE_DURATION_MEDIAN)).toBe(
      DashboardSignalLevel.OK,
    );
  });

  it('멈춘 이체는 1건부터 위험', () => {
    expect(evaluateSignalLevel(0, null, T.TRANSFER_STUCK)).toBe(
      DashboardSignalLevel.OK,
    );
    expect(evaluateSignalLevel(1, null, T.TRANSFER_STUCK)).toBe(
      DashboardSignalLevel.CRITICAL,
    );
  });
});
