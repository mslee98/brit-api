# P0-5 Matching (Browse+Apply→Accept)

구매자가 판매 후보를 보고 신청한다. 판매자 Accept에서 Trade가 생긴다. Worker는 Trade를 만들지 않고 MATCHING TTL만 만료한다.

## 목표

```text
BuyOrder MATCHING
  → GET candidates (Exact / Near Projection)
  → POST apply → TradeRequest → 판매자 Accept (P0-5b) → Trade
  (레거시 POST match 는 MATCH_ENDPOINT_RETIRED · 410. 본문 삭제 B12)
```

## 정책

- **Exact**: `sell.remaining == buy.coin_amount`
- **Near (금액 변경형)**: remaining ≠ buy 이지만 `|diff|/buy ≤ near_match_max_ratio_bps`. Trade 금액 = **sell remaining 전액**. 구매 분할 없음.
- Candidate 테이블 없음. `matching_attempts`는 선택 결과 이력.
- 자동 rematch / SKIP LOCKED 자동 체결 **없음**.
- 공개 Apply `origin`은 서버가 `MATCHING`으로 고정 (클라이언트 body 무시 · B8).

## 핵심 파일

| 역할 | 경로 |
|---|---|
| Apply / Accept / 후보 | `src/modules/matching/matching.service.ts` |
| Worker | `matching.worker.ts` (`@Interval(2000)` TTL EXPIRED) |
| 상수 | `domain/constants/matching.constants.ts` (`BUY_MATCHING_TIMEOUT_SECONDS=900`) |
| Trade 생성 | `trade.service.ts` `createMatchedTradeInTransaction` (Accept 경로) |
| 예외 | `matching/exceptions/matching.exceptions.ts` |

실시간 신호는 [p0-4-orders.md](./p0-4-orders.md) `/orders`. 후보 폴링은 없다. `matching.changed`는 판매 잔량이 실제로 바뀐 뒤에만 보낸다. Request TTL 만료는 `EXPIRED`로 저장됐을 때만 발행하고, 이미 수락됐거나 아직 기한 전인 no-op은 보내지 않는다. 매칭 대기는 `buy-order:{id}`에 join하고, 진입 시 candidates GET을 한 번 친 뒤 `matching.changed`가 오면 짧게 모아 다시 한 번 친다. 신청 상태는 `trade-request.updated` 뒤 request GET.

규모 대비: NEAR 판정 `|sell - buy| * 10000 <= buy * ratioBps`를 `domain/near-match-range.ts`에서 닫힌 금액 범위로 바꿔 쓴다. 후보 쿼리는 `sellRangeForBuy` 범위를 `BETWEEN`으로 붙여 `ix_sell_orders_matchable_remaining`(매칭 가능 판매만의 부분 인덱스)를 타고, 신호 대상 구매는 `buyRangeForSell` 범위로 `ix_buy_orders_matching_amount`에서 찾는다. 판매자 완료 거래 수는 `ix_trades_seller_completed`로 센다. 마이그레이션 `1753440000000-AddMatchingScaleIndexes`.

## API

| Method | Path | 설명 |
|---|---|---|
| GET | `/buy-orders/:id/candidates?type=EXACT\|NEAR&limit&cursor` | 후보 |
| POST | `/buy-orders/:id/apply` | TradeRequest 생성 + Sell 예약. Idempotency-Key 필수 |
| POST | `/buy-orders/:id/match` | **폐기.** `MATCH_ENDPOINT_RETIRED`(410). Apply→Accept만 |
| GET | `/buy-orders/:id/matching-status` | status + optional `candidateSummary` |

정렬:

- Exact: `completed_trade_count DESC`, `created_at ASC`, `id ASC`
- Near: `abs(diff) ASC`, 그다음 Exact와 동일

필터: OPEN/PARTIALLY_MATCHED, remaining>0, seller≠buyer, 판매자 ACTIVE + ACTIVE 계좌.

## Apply TX (요약)

1. Buy `pessimistic_write` — `MATCHING`, TTL 미만료. 활성 Buy 상한(B9)은 **Buy 생성** 시 (`ACTIVE_BUY_ORDER_EXISTS`)
2. Sell `pessimistic_write` — 불가면 `SELL_ORDER_UNAVAILABLE`
3. 서버 재계산 vs expected → 불일치 `CANDIDATE_CHANGED`
4. Sell remaining→reserved, TradeRequest `PENDING_SELLER`, Buy `REQUEST_PENDING`
5. Trade는 **만들지 않음** → Accept (P0-5b)

## Worker

`MATCHING AND created_at + 900s <= now` → `EXPIRED`. Trade 생성 금지. 만료 시 `buy_orders.expired_at = now`를 함께 기록한다(Worker `expireBuyOrder`와 신청 시점 TTL 확인 두 경로 모두, 2026-12-09 — 대시보드 만료 집계 기준).

## 예외

| code | HTTP | 언제 |
|---|---|---|
| `MATCHING_BUY_ORDER_NOT_MATCHABLE` | 409 | MATCHING 아님 / TTL 만료 |
| `MATCHING_ALREADY_MATCHED` | 409 | 이미 MATCHED |
| `SELL_ORDER_UNAVAILABLE` | 409 | Sell 선점/불가 |
| `CANDIDATE_CHANGED` | 409 | expected 불일치 |
| `MATCHING_SELL_ORDER_CHANGED` | 409 | lot 할당 실패 등 |
| `BUY_ORDER_NOT_FOUND` | 404 | |
| `MATCHING_POLICY_NOT_FOUND` | 404 | |
| `INVALID_CANDIDATE_CURSOR` | 409 | |
| `MATCH_ENDPOINT_RETIRED` | 410 | 레거시 `/match` |
| `ACTIVE_BUY_ORDER_EXISTS` | 409 | 동시 active Buy (B9) |

## 주의

1. Market API와 candidates를 합치지 말 것.
2. 프론트는 진입 시 candidates GET 한 번, 이후 `matching.changed`만 다시 조회한다. 받은 후보는 바로 목록에 넣고, 새로 생긴 판매자만 이어서 보여 준다. 확인 시트는 행을 눌렀을 때만 연다. 2.5초 폴링과 1.5초 순차 공개는 쓰지 않는다.
3. auto_match fallback은 P0 제외.
4. `/match`를 다시 열거나 `selectMatch` 본문을 복원하지 말 것.

## 다음

판매자 수락 후 Trade + 구매자 PWA Push: [p0-5b-seller-accept.md](./p0-5b-seller-accept.md),  
[trade-seller-accept-flow.md](../../../brit-front/docs/process/trade-seller-accept-flow.md).
