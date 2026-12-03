import { NotificationEventType } from './enums/notification-event-type.enum';

export type NotificationPreferenceKey =
  | 'tradePush'
  | 'disputePush'
  | 'registrationPush';

export type NotificationPreferences = {
  tradePush: boolean;
  disputePush: boolean;
  registrationPush: boolean;
};

export const DEFAULT_NOTIFICATION_PREFERENCES: NotificationPreferences = {
  tradePush: true,
  disputePush: true,
  registrationPush: true,
};

/** 이벤트 → preference 키. null이면 필터 없음(푸시 허용). */
export function preferenceKeyForEventType(
  eventType: NotificationEventType,
): NotificationPreferenceKey | null {
  if (eventType.startsWith('TRADE_')) {
    return 'tradePush';
  }
  if (eventType.startsWith('DISPUTE_')) {
    return 'disputePush';
  }
  if (
    eventType === NotificationEventType.USER_REGISTRATION_APPROVED ||
    eventType === NotificationEventType.USER_REGISTRATION_REJECTED
  ) {
    return 'registrationPush';
  }
  return null;
}

export function isPushAllowedByPreferences(
  preferences: NotificationPreferences,
  eventType: NotificationEventType,
): boolean {
  const key = preferenceKeyForEventType(eventType);
  if (!key) {
    return true;
  }
  return preferences[key];
}
