---
paths:
  - "src/modules/trades/**/*.ts"
---

<!-- Cursor `brit-api/.cursor/rules/p0-trades.mdc`에서 이전(2026-12-06, 원본은 git 이력). 이 파일이 기준이다. -->

# Trade

작업 전 `docs/p0/p0-6-trade.md`를 읽는다. 분쟁은 `docs/p0/p0-7-disputes.md`.

- 상태 전이는 허용 집합만. `PAYMENT_TIMEOUT`은 취소가 아니다. Coin은 reserved 유지.
- 입금 후 단측 cancel 금지 (`TRADE_CANNOT_CANCEL_AFTER_PAYMENT`). 쌍방취소는 `trade_events` 4단계.
- confirm = TX A(`COIN_TRANSFERRING`) + TX B(원장 이전). TX B 실패 시 200 + Worker 재처리. confirm 200이 `COMPLETED`를 보장하지 않는다.
- 같은 버튼 재클릭은 409가 아니라 `alreadyReported` / `alreadyConfirmed`.
- 완료 거래를 API로 `CANCELLED`로 되돌리지 않는다. `DISPUTED` 진입·판결은 P0-7 (`deny-payment` / `disputes` / `resolve-dispute`). 큐·배정은 `/admin/disputes`. 채팅은 `/disputes/:id/messages`.
- Matching과 같이 OrdersModule import 금지.
- 알림은 `docs/p0/p0-notifications.md`(사건 1 + 수신자 N, Push outbox)를 따른다.
