import { NotificationEventType } from './enums/notification-event-type.enum';
import {
  isPushAllowedByPreferences,
  preferenceKeyForEventType,
} from './notification-preference.util';

describe('preferenceKeyForEventType', () => {
  it('TRADE_* → tradePush', () => {
    expect(
      preferenceKeyForEventType(NotificationEventType.TRADE_COMPLETED),
    ).toBe('tradePush');
  });

  it('DISPUTE_* → disputePush', () => {
    expect(
      preferenceKeyForEventType(NotificationEventType.DISPUTE_OPENED),
    ).toBe('disputePush');
  });

  it('가입 승인·반려 → registrationPush', () => {
    expect(
      preferenceKeyForEventType(
        NotificationEventType.USER_REGISTRATION_APPROVED,
      ),
    ).toBe('registrationPush');
    expect(
      preferenceKeyForEventType(
        NotificationEventType.USER_REGISTRATION_REJECTED,
      ),
    ).toBe('registrationPush');
  });

  it('관리자 가입요청·파트너 연결은 필터 없음', () => {
    expect(
      preferenceKeyForEventType(
        NotificationEventType.USER_REGISTRATION_REQUESTED,
      ),
    ).toBeNull();
    expect(
      preferenceKeyForEventType(
        NotificationEventType.PARTNER_LINK_APPROVAL_REQUESTED,
      ),
    ).toBeNull();
  });
});

describe('isPushAllowedByPreferences', () => {
  const prefs = {
    tradePush: false,
    disputePush: true,
    registrationPush: false,
  };

  it('꺼진 카테고리는 false', () => {
    expect(
      isPushAllowedByPreferences(prefs, NotificationEventType.TRADE_COMPLETED),
    ).toBe(false);
    expect(
      isPushAllowedByPreferences(
        prefs,
        NotificationEventType.USER_REGISTRATION_APPROVED,
      ),
    ).toBe(false);
  });

  it('켜진 카테고리·미매핑은 true', () => {
    expect(
      isPushAllowedByPreferences(prefs, NotificationEventType.DISPUTE_OPENED),
    ).toBe(true);
    expect(
      isPushAllowedByPreferences(
        prefs,
        NotificationEventType.PARTNER_LINK_APPROVAL_REQUESTED,
      ),
    ).toBe(true);
  });
});
