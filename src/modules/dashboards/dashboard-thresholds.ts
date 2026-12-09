import { MemberHealthSignalId } from './domain/enums/member-health-signal-id.enum';
import { NO_BOUND, type SignalThreshold } from './utils/dashboard-signal.util';

/**
 * 회원 대시보드 문제 신호 기준 (p0-admin-dashboard.md §3.4, D-10 가정).
 * 응답에 함께 내려가므로 바꾸면 프론트 수정 없이 반영된다.
 */
export const MEMBER_HEALTH_THRESHOLDS: Record<
  MemberHealthSignalId,
  SignalThreshold
> = {
  MATCH_SUCCESS_RATE: {
    warning: { ...NO_BOUND, min: 7000 },
    critical: { ...NO_BOUND, min: 5000 },
  },
  DEMAND_SUPPLY_RATIO: {
    warning: { ...NO_BOUND, min: 5000, max: 20000 },
    critical: null,
  },
  SELLER_ACCEPT_RATE: {
    warning: { ...NO_BOUND, min: 6000 },
    critical: { ...NO_BOUND, min: 4000 },
  },
  PAYMENT_TIMEOUT_RATE: {
    warning: { ...NO_BOUND, max: 1000 },
    critical: { ...NO_BOUND, max: 2000 },
  },
  DISPUTE_RATE: {
    warning: { ...NO_BOUND, max: 200 },
    critical: { ...NO_BOUND, max: 300 },
  },
  TRADE_DURATION_MEDIAN: {
    warning: { ...NO_BOUND, maxRatioToPreviousBps: 15000 },
    critical: null,
  },
  TRANSFER_STUCK: {
    warning: null,
    critical: { ...NO_BOUND, max: 0 },
  },
};
