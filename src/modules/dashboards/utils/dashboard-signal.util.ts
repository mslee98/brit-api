import { DashboardSignalLevel } from '../domain/enums/dashboard-signal-level.enum';

/**
 * 신호 기준. 값이 `min` 미만이거나 `max` 초과면 그 수준이다.
 * `maxRatioToPreviousBps`는 직전 대비 배율 상한 (15000 = 직전의 1.5배 초과면 걸림).
 */
export type SignalBound = {
  min: number | null;
  max: number | null;
  maxRatioToPreviousBps: number | null;
};

export type SignalThreshold = {
  warning: SignalBound | null;
  critical: SignalBound | null;
};

export const NO_BOUND: SignalBound = {
  min: null,
  max: null,
  maxRatioToPreviousBps: null,
};

function breaches(
  bound: SignalBound | null,
  value: number,
  previous: number | null,
): boolean {
  if (!bound) {
    return false;
  }
  if (bound.min !== null && value < bound.min) {
    return true;
  }
  if (bound.max !== null && value > bound.max) {
    return true;
  }
  return (
    bound.maxRatioToPreviousBps !== null &&
    previous !== null &&
    previous > 0 &&
    value * 10000 > previous * bound.maxRatioToPreviousBps
  );
}

/** 값이 없으면(분모 0·표본 없음) OK. 위험 기준이 먼저 */
export function evaluateSignalLevel(
  value: number | null,
  previous: number | null,
  threshold: SignalThreshold,
): DashboardSignalLevel {
  if (value === null) {
    return DashboardSignalLevel.OK;
  }
  if (breaches(threshold.critical, value, previous)) {
    return DashboardSignalLevel.CRITICAL;
  }
  if (breaches(threshold.warning, value, previous)) {
    return DashboardSignalLevel.WARNING;
  }
  return DashboardSignalLevel.OK;
}
