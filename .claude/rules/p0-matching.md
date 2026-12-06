---
paths:
  - "src/modules/matching/**/*.ts"
  - "src/modules/market/**/*.ts"
---

<!-- Cursor `brit-api/.cursor/rules/p0-matching.mdc`에서 이전(2026-12-06, 원본은 git 이력). 이 파일이 기준이다. -->

# Matching

작업 전 `docs/p0/p0-5-matching.md`와 `docs/p0/p0-5b-seller-accept.md`(Apply→Accept, 현재 구현)를 읽는다. 정책 SoT는 front `docs/process/trade-seller-accept-flow.md`. `p0-5b-m1-m4-plan.md`는 완료된 작업 지시서(이력)다.

- `POST /buy-orders`는 MATCHING 세션만 만든다. Trade는 Apply→Accept로 생긴다. 레거시 `POST .../match`는 410 `MATCH_ENDPOINT_RETIRED`(SEC-B1)이며 되살리지 않는다.
- Candidate는 Projection. Exact/Near 정렬·필터는 Backend.
- Near = 금액 변경형 (Trade 금액 = sell remaining 전액).
- Sell 잠금: 사용자 선택 시 `FOR UPDATE` (SKIP LOCKED 없음).
- Worker: MATCHING TTL → EXPIRED만. 자동 체결 금지. (`REQUEST_PENDING`은 Buy TTL로 죽이지 않음 — M4)
- `OrdersModule` import 금지(순환). Buy/Sell 엔티티는 `TypeOrmModule.forFeature`로 직접 등록.
- Trade는 `WAITING_BUYER_PAYMENT`. 매칭 시 wallet consume 하지 않는다 (P0-6).
- P0-5b: Apply에서만 remaining↓ reserved↑. Accept는 재차감 없음.
