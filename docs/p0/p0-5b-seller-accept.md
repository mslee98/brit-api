# P0-5b 판매자 수락 매칭 (M1~M4 백엔드 코어 구현)

> **상태:** M0 정책 + **M1~M4 코드 구현** (Apply→Accept/Reject/Cancel/Expire).  
> **레거시 `/match`:** B1부터 공개 진입 차단 (`MATCH_ENDPOINT_RETIRED`). 본문 삭제는 [security-money-flow-hardening.md](./security-money-flow-hardening.md) B12.  
> **전문(UX·TX·테스트):** [trade-seller-accept-flow.md](../../../brit-front/docs/process/trade-seller-accept-flow.md) **v0.4**  
> **작업 지시서:** [p0-5b-m1-m4-plan.md](./p0-5b-m1-m4-plan.md)

## 요약

```text
Apply → remaining↓ reserved↑ → TradeRequest PENDING_SELLER → Buy REQUEST_PENDING
Accept → (재차감 없음) Trade Binding → Buy MATCHED → 입금 TTL 시작
Reject|Expire|Cancel → release() → reserved↓ remaining↑ → Buy MATCHING
                                                        (origin=MARKET이면 Buy CANCELLED)
  ※ Sell이 이미 CANCELLED면 remaining/OPEN 부활 금지 (B6: reserved→cancelled + 지갑 unlock).
    Accept도 CANCELLED Sell 거부.
```

`trade_requests.origin` (pg enum `trade_request_origin`, 기본 `MATCHING`). 거래소 요청은 `POST /v1/buy-orders/market-request` (body `sellOrderId`, `expectedCoinAmount`, `Idempotency-Key` 필수)로 BuyOrder 생성과 Apply(`MARKET`, 정확 매칭)를 한 트랜잭션에서 처리한다. Apply가 실패하면 BuyOrder도 롤백된다. `MARKET` 요청은 종료 시 MATCHING 탐색으로 돌아가지 않고 구매 주문을 닫으며, 거절 푸시 deepLink는 `/market`. apply body의 `origin`은 하위 호환용으로만 남아 있다.

Push: `notification_events` / `notification_recipients` + `user_push_subscriptions` / `notification_outbox` — **구현됨**. 요청 도착(판매자)·수락·거절(구매자) 알림을 같은 TX에서 outbox에 넣고 worker가 Web Push로 보낸다. 상세는 [p0-notifications.md](./p0-notifications.md).  
신규 `notifications` 테이블 없음.

## API (코드)

| Method | Path | 비고 |
|--------|------|------|
| POST | `/buy-orders/:id/apply` | `Idempotency-Key` |
| POST | `/trade-requests/:id/accept` | 멱등: 기존 tradeId |
| POST | `/trade-requests/:id/reject` | `reasonCode` |
| POST | `/trade-requests/:id/cancel` | 구매자 |
| GET | `/trade-requests/:id` | JOIN으로 tradeId + `buyer` 요약 |
| GET | `/sell-orders/:id/pending-request` | 판매자 pending 1건 + `buyer` 요약 |
| GET | `/buy-orders/:id/candidates` | `MATCHING`만. `REQUEST_PENDING` → 409 |

### TradeRequest `buyer` 요약

판매자 수락 UI용. `pending-request` / `GET trade-requests/:id` / reject·cancel 응답에 포함.

| 필드 | 의미 |
|------|------|
| `nicknameMasked` | `maskNickname(profile.nickname)` |
| `completedTradeCount` | buyer의 `COMPLETED` trade 수 |
| `completionRate` | `floor(completed / (completed + 구매자 귀책 취소) * 100)`. 구매자 귀책 취소 = 입금 전 구매자 취소(`TRADE_CANCELLED`, actor BUYER, previous WAITING_BUYER_PAYMENT) + 미입금 확정(previous PAYMENT_TIMEOUT). 판매자 취소·합의·분쟁 강제 취소 제외. 분모 0이면 `null` |

## 스키마·런타임

- `trade_requests` + pending Buy/Sell partial unique  
- `trades.trade_request_id` NULL UNIQUE (기존 `/match` Trade 호환; Accept부터 채움)  
- `buy_order_status.REQUEST_PENDING`  
- `matching_policies.trade_request_timeout_seconds` (180)  
- Buy TTL Worker: **`MATCHING`만**. Request TTL: MatchingWorker → `expireTradeRequest`  
- release: [`TradeRequestReservationService`](../../src/modules/matching/trade-request-reservation.service.ts)

## 다음

M5~M6 Front UX·M7 Push Outbox는 반영됨 (Push: [p0-notifications.md](./p0-notifications.md)).  
p0-5-matching 전면 개정·`/match` deprecate는 M10.

Front(1인 1활성): `FULLY_RESERVED` enum/API 변경 없음. 활성 Sell 조회에 상태만 포함해 pending Sheet·홈 Entry를 유지한다. 상세는 trade-seller-accept-flow §18.
