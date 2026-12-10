# P0 Admin — 대시보드 API (회원 · 업체)

> **문서 상태:** 계약 v0.7 · 2026-12-09 · **구현 중** — ✅ `buy_orders.expired_at` · ✅ KST 경계 유틸 + P8 KST 전환 · ✅ 업체 대시보드 P1~P7 전부 · ✅ 회원 대시보드 M1~M6 전부 · 다음: brit-admin 화면 (§7)
> **범위:** 어드민 홈의 **회원 대시보드**(P2P 거래)와 **업체 대시보드**(CHARGE/REDEEM · 수수료 수익) 조회 API. 읽기만 한다 — 상태를 바꾸는 엔드포인트 없음.
> **설계 원본:** `brit-admin/docs/admin-home-dashboard-design.md` v0.6 (데이터 정의 §1 · 결정 §4). 지표의 **뜻**은 그 문서, **경로·응답·계산 SQL 기준**은 이 문서가 SoT다.
> **폴더(예정):** `src/modules/dashboards/` — 컨트롤러 2개(`admin-member-dashboard`, `admin-partner-dashboard`) + 서비스 2개. **타 모듈 Repository를 주입하지 않는다.** 여러 도메인을 가로지르는 읽기 집계라 `transactions/transaction-history.service.ts`와 같이 `@InjectDataSource()` + 읽기 전용 SQL만 쓴다. 순수 함수는 import해 재사용한다(`partners/utils/partner-fee-policy-select.util.ts` `selectApplicableFeePolicy`, `partners/utils/partner-fee.util.ts` `calculateTotalFee`).

---

## 1. 확정 정책

| ID | 항목 | 확정 |
|---|---|---|
| D-1 | 첫 화면 | 리더·`SYS_ADMIN` → 업체 대시보드, 그 밖의 관리자 → 워크벤치 (프론트 라우팅. API 영향 없음) |
| D-2 | 날짜 경계 | **KST** 하루 `00:00 ≤ t < 다음 날 00:00`. 서버가 경계를 계산한다 |
| D-3 | 기준 시각 | 완료 = `completed_at`, 취소 = `cancelled_at`, 실패 = `failed_at`, 생성·접수 = `created_at`/`requested_at` |
| D-4 | 권한 | 회원 대시보드: `ADMIN`·`SYS_ADMIN`. **업체 대시보드 전체: 리더 또는 `SYS_ADMIN`** (`assertIsLeaderOrSysAdmin` → `403 FORBIDDEN`) |
| D-8 | 단위 | 1 Coin = 1원. 금액은 **bigint 문자열**, 비율은 **bps 정수**(0.70% = `70`). float 금지 |
| D-13 | 수익 계산 | 표준 0.7%를 곱하지 않는다. 수익 = 건별 스냅샷 `total_fee_amount` 합. 할인 = **그 시각 그 업체 계약 정책** 대비 |
| D-16 | 0% 요율 | 종료일 있는 정책에만 허용. 종료일 없는 0% 정책은 감시 `ZERO_RATE_CONTRACT`(위험) |
| D-19 | 계약/프로모션 | 구분 컬럼 없음. **활성 + `effective_to` 있음 = 기간 한정(프로모션)**, **활성 + `effective_to` 없음 = 계약** |
| — | 합계 | 서버 SQL 집계만. 프론트에서 페이지 합산하지 않는다 |
| — | 개인정보 | 대시보드 응답에 계좌번호·전화·주민번호 없음. 회원 상위 목록은 `userId`·이름·로그인 ID·건수·금액만 |

**가정 (구현하며 확인, 설계 문서 §4):** D-6 주는 월요일 시작 · D-7 비교는 같은 길이 직전 기간 · D-10 문제 신호 기준값은 §3.4 기본값(서버 상수, v2에 설정 테이블).
**제외 (v1):** D-5 엑셀 · D-9 정산서(청구·입금·연체) · 전년 동기 비교 · 일 단위 집계 테이블(느려지면 v2, §6).

---

## 2. 공통

### 2.1 경로·권한

- Prefix `/v1`. 경로 `/v1/admin/dashboards/members/*`, `/v1/admin/dashboards/partners/*`.
- Guard: `JwtAuthGuard` + `RolesGuard`(`ADMIN`, `SYS_ADMIN`) + `ActiveAdminGuard` (업체 어드민 컨트롤러와 같다). 업체 대시보드는 핸들러에서 `assertIsLeaderOrSysAdmin`.
- 모두 `GET`. 감사 로그 남기지 않는다(조회).

### 2.2 기간 파라미터 (`period` · `date`)

| 파라미터 | 값 | 규칙 |
|---|---|---|
| `period` | `ALL` · `MONTH` · `WEEK` · `DAY` | 필수 |
| `date` | `YYYY-MM-DD` (KST 날짜) | `ALL`이 아니면 필수. 그 날을 포함하는 달·주(월요일 시작)·하루. 미래 날짜 → `400 DASHBOARD_INVALID_PERIOD` |

서버가 계산해 돌려준다 (반열린 구간 `[from, to)`, 응답의 날짜는 KST 날짜, `to`는 **마지막 날**을 준다):

```json
{
  "range": { "period": "WEEK", "from": "2026-12-07", "to": "2026-12-13", "timezone": "Asia/Seoul", "partial": true },
  "previousRange": { "from": "2026-11-30", "to": "2026-12-06" },
  "asOf": "2026-12-09T05:32:00.000Z"
}
```

- `partial: true` — 기간이 아직 끝나지 않음(오늘 포함). 직전 기간도 **같은 경과 시간까지만** 자르지 않는다(전체 기간 비교). 프론트는 `partial`이면 증감 옆에 '진행 중' 표시.
- `ALL`이면 `from: null`(처음부터), `to`는 오늘, `partial: true`, `previousRange: null`, 모든 `previous`는 `null`.
- 경계 계산: `date`(KST) → `from = (date 00:00 Asia/Seoul)` UTC 시각. SQL은 `col >= :fromUtc AND col < :toUtc` (인덱스 사용 가능하게 컬럼에 함수 씌우지 않는다).

### 2.3 추이 파라미터 (`bucket` · `from` · `to`)

| 파라미터 | 값 | 규칙 |
|---|---|---|
| `bucket` | `DAY` · `WEEK` · `MONTH` | 필수 |
| `from`, `to` | `YYYY-MM-DD` (KST, 양끝 포함) | 필수. 칸 수 초과(`DAY` 92 · `WEEK` 104 · `MONTH` 60) → `400 DASHBOARD_RANGE_TOO_LARGE` · `from > to` → `400 DASHBOARD_INVALID_PERIOD` |

- 버킷 키: `date_trunc('<bucket>', col AT TIME ZONE 'Asia/Seoul')` (WEEK는 PostgreSQL 기본 = 월요일). 빈 칸도 0으로 채워 돌려준다.

### 2.4 값 모양

- 기간 값: `{ "value": …, "previous": … }` (`ALL`이면 `previous: null`). 증감률은 프론트 계산(직전 0 → '—').
- 금액: `"3840000"` (문자열). 건수·사람 수: 정수. 비율: `*Bps` 정수, 분모 0이면 `null`(0과 구분).
- 시간(중앙값 등): `*Seconds` 정수, 표본 없으면 `null`.
- 지금 값(스냅샷): 기간 파라미터를 받지 않고 `asOf`만 준다.
- enum은 원문 그대로 준다(사유·상태). 라벨은 프론트 copy helper.

### 2.5 캐시·성능

- **서버 캐시 없음 (v1).** 규칙상 초기 캐시 도입 금지(`.claude/rules/quality.md`). 프론트가 60초 `staleTime` + 60초 자동 갱신으로 부하를 줄인다.
- `ALL`·`MONTH`도 v1은 실시간 SQL. p95 > 1초면 먼저 §6 인덱스, 그래도 느리면 집계 테이블(v2) 또는 캐시를 그때 결정한다.

### 2.6 오류

| HTTP | `code` | 언제 |
|---|---|---|
| 400 | `VALIDATION_ERROR` (기존 ValidationPipe) | 형식 오류 (enum·날짜 형식) |
| 400 | `DASHBOARD_INVALID_PERIOD` | 신규. `period≠ALL`인데 `date` 없음, 미래 날짜, `from > to` |
| 400 | `DASHBOARD_RANGE_TOO_LARGE` | 신규. 추이 칸 수 초과 |
| 403 | `FORBIDDEN` (기존 `AdminDomainException.forbidden`) | 업체 대시보드에 리더·SYS_ADMIN 아님 |
| 404 | `PARTNER_NOT_FOUND` (기존) | 업체 하나 대시보드의 `partnerId` 없음 |

---

## 3. 회원 대시보드 (`/admin/dashboards/members`)

| # | 경로 | 기간 | 내용 (설계 §1.1) |
|---|---|---|---|
| M1 | `GET /summary?period&date` | 기간 | A 이용 규모 · C 실패 합계 · D 분쟁 합계 · G 회원 흐름 |
| M2 | `GET /live` | 스냅샷 | B 지금 상태 |
| M3 | `GET /series?bucket&from&to` | 추이 | 버킷별 완료·분쟁·취소 |
| M4 | `GET /health?period&date` | 기간 | E 문제 신호 · 퍼널 · 단계별 시간 |
| M5 | `GET /breakdowns?period&date` | 기간 | 사유·결말·경로별 |
| M6 | `GET /top?period&date&rank&limit` | 기간 | F 회원별 상위 |

### 3.1 M1 `summary`

| 필드 | 계산 |
|---|---|
| `trades.completed.count` · `coinAmount` · `paymentAmount` | `trades` `status = COMPLETED`, `completed_at ∈ 기간`. `COUNT`, `SUM(coin_amount)`, `SUM(payment_amount)` |
| `trades.created.count` | `trades.created_at ∈ 기간` (분쟁률·기한 초과율 분모) |
| `trades.cancelled.count` | `status = CANCELLED`, `cancelled_at ∈ 기간` |
| `trades.paymentTimedOut.count` | `trade_events.event_code = BUYER_PAYMENT_TIMED_OUT`, `created_at ∈ 기간` (같은 거래 여러 번이면 1로: `COUNT(DISTINCT trade_id)`) |
| `trades.sellerConfirmTimedOut.count` | 같은 방식, `SELLER_CONFIRMATION_TIMED_OUT` |
| `traders` · `buyers` · `sellers` | 완료 거래의 `buyer_user_id ∪ seller_user_id` 고유 수 / 각각 고유 수 |
| `orders.buyCreated.count` · `coinAmount` | `buy_orders.created_at ∈ 기간`, `SUM(coin_amount)` |
| `orders.sellListed.count` · `coinAmount` | `sell_orders.created_at ∈ 기간`, `SUM(original_coin_amount)` (거래소 등록) |
| `orders.buyExpired.count` · `buyCancelled.count` | `EXPIRED`: `expired_at ∈ 기간` · `CANCELLED`: `cancelled_at ∈ 기간`. `buy_orders.expired_at`은 2026-12-09 추가(`matching.service.ts` 만료 두 경로에서 기록). 추가 전 만료 행은 마이그레이션에서 `updated_at`으로 채운다 |
| `disputes.opened` | `trade_disputes.requested_at ∈ 기간` |
| `disputes.rateBps` | `opened × 10000 / trades.created.count` |
| `disputes.resolved` | `status = RESOLVED`, `resolved_at ∈ 기간` |
| `members.submitted` · `approved` · `rejected` · `suspended` | `users.registration_submitted_at` · `approved_at` · `rejected_at` · `suspended_at` ∈ 기간 |
| `members.bankChangeRequested` | `user_bank_accounts.replaces_bank_account_id IS NOT NULL`, `requested_at ∈ 기간` |

응답:

```json
{
  "range": { "...": "§2.2" }, "previousRange": { "...": "" }, "asOf": "…",
  "trades": {
    "completed": { "count": { "value": 128, "previous": 117 }, "coinAmount": { "value": "3840000", "previous": "3510000" }, "paymentAmount": { "value": "3840000", "previous": "3510000" } },
    "created": { "count": { "value": 148, "previous": 136 } },
    "cancelled": { "count": { "value": 9, "previous": 6 } },
    "paymentTimedOut": { "count": { "value": 14, "previous": 8 } },
    "sellerConfirmTimedOut": { "count": { "value": 2, "previous": 1 } },
    "traders": { "value": 96, "previous": 90 },
    "buyers": { "value": 61, "previous": 58 },
    "sellers": { "value": 47, "previous": 44 }
  },
  "orders": {
    "buyCreated": { "count": { "value": 180, "previous": 160 }, "coinAmount": { "value": "5400000", "previous": "4800000" } },
    "sellListed": { "count": { "value": 75, "previous": 80 }, "coinAmount": { "value": "4100000", "previous": "4300000" } },
    "buyExpired": { "count": { "value": 21, "previous": 12 } },
    "buyCancelled": { "count": { "value": 5, "previous": 7 } }
  },
  "disputes": { "opened": { "value": 4, "previous": 3 }, "resolved": { "value": 3, "previous": 3 }, "rateBps": { "value": 270, "previous": 220 } },
  "members": { "submitted": { "value": 14, "previous": 10 }, "approved": { "value": 11, "previous": 9 }, "rejected": { "value": 1, "previous": 0 }, "suspended": { "value": 0, "previous": 1 }, "bankChangeRequested": { "value": 3, "previous": 2 } }
}
```

### 3.2 M2 `live` (지금 기준)

| 필드 | 계산 |
|---|---|
| `matching.count` · `coinAmount` | `buy_orders.status IN (MATCHING, REQUEST_PENDING)`, `SUM(coin_amount - matched_coin_amount)` |
| `sellerResponsePending.count` | `trade_requests.status = PENDING_SELLER` |
| `market.count` · `remainingCoinAmount` | `sell_orders.status IN (OPEN, PARTIALLY_MATCHED)`, `SUM(remaining_coin_amount)` |
| `tradesInProgress` | `trades.status`별 건수: `WAITING_BUYER_PAYMENT` · `WAITING_SELLER_CONFIRMATION` · `COIN_TRANSFERRING` |
| `stuck.paymentTimeout` | `status = PAYMENT_TIMEOUT` 건수 |
| `stuck.disputed` | `status = DISPUTED` 건수 (+ `disputesUnassigned`: `trade_disputes.status = OPEN_UNASSIGNED`) |
| `stuck.transferOver30m` | `status = COIN_TRANSFERRING AND coin_transfer_started_at < now() - 30분` 건수 + 거래 id 최대 20개 (목록 링크용) |

```json
{
  "asOf": "…",
  "matching": { "count": 12, "coinAmount": "360000" },
  "sellerResponsePending": { "count": 3 },
  "market": { "count": 41, "remainingCoinAmount": "2310000" },
  "tradesInProgress": { "WAITING_BUYER_PAYMENT": 5, "WAITING_SELLER_CONFIRMATION": 2, "COIN_TRANSFERRING": 0 },
  "stuck": { "paymentTimeout": 1, "disputed": 2, "disputesUnassigned": 1, "transferOver30m": { "count": 0, "tradeIds": [] } }
}
```

- `matched_coin_amount`가 null이면 0으로 본다 (아직 매칭 전).
- 30분 기준은 `asOf − 30분` (SQL `now()`가 아니라 서버가 넘긴 시각). `tradeIds`는 이체 시작이 오래된 순, 최대 20개(`dashboard.constants.ts` `MAX_REF_IDS`, P5와 같음).

### 3.3 M3 `series`

버킷마다: `completedCount` · `completedCoinAmount` · `paymentAmount`(완료 시각 기준) · `createdCount`(생성 시각) · `cancelledCount`(`cancelled_at`) · `disputesOpened`(`requested_at`). 지표마다 자기 시각으로 버킷을 나누므로 같은 거래가 생성·완료 버킷에 따로 잡힌다. 쿼리 파라미터는 `bucket`·`from`·`to`만 (업체 P3의 `partnerId` 없음). 버킷 키 SQL은 `utils/dashboard-sql.util.ts` `kstBucketKeySql`로 P3와 같이 쓴다.

```json
{ "bucket": "DAY", "from": "2026-12-01", "to": "2026-12-09", "timezone": "Asia/Seoul", "asOf": "…",
  "items": [ { "key": "2026-12-01", "completedCount": 18, "completedCoinAmount": "540000", "paymentAmount": "540000", "createdCount": 21, "cancelledCount": 1, "disputesOpened": 0 } ] }
```

### 3.4 M4 `health`

신호 (`signals[]`): `{ id, unit, value, previous, level, threshold, numerator, denominator }`.

- `unit`: `BPS` · `SECONDS` · `COUNT`. `level`: `OK` · `WARNING` · `CRITICAL`.
- `threshold`: `{ warning, critical }`, 각각 `{ min, max, maxRatioToPreviousBps }` 또는 `null`. 값이 `min` 미만·`max` 초과·직전의 `maxRatioToPreviousBps/10000`배 초과면 그 수준 (위험 먼저). 경계값은 통과.
- `numerator`·`denominator`는 툴팁용 문자열(설계 §3.5 '분모를 보여 준다'). 분모 0·표본 없음이면 `value: null`, `level: "OK"`. 직전 분모 0이면 `previous: null`.
- `TRANSFER_STUCK`은 지금 값이라 `previous: null`. M1 `paymentTimedOut`·`disputes`와 M2 `transferOver30m`와 같은 SQL을 쓴다.

| `id` | 계산 | `WARNING` | `CRITICAL` |
|---|---|---|---|
| `MATCH_SUCCESS_RATE` | `matching_attempts.result = MATCHED` / 전체 (`attempted_at ∈ 기간`, `SUGGESTED` 제외) | < 7000 | < 5000 |
| `DEMAND_SUPPLY_RATIO` | 구매 주문 금액 / 판매 등록 금액 (×10000) | 5000 밖 ~ 20000 밖 | — |
| `SELLER_ACCEPT_RATE` | `trade_requests` `ACCEPTED` / (`ACCEPTED`+`REJECTED`+`EXPIRED`), 결말 시각(`accepted_at`/`rejected_at`/`expired_at`) ∈ 기간 | < 6000 | < 4000 |
| `PAYMENT_TIMEOUT_RATE` | M1 `paymentTimedOut` / `trades.created` | > 1000 | > 2000 |
| `DISPUTE_RATE` | M1 `disputes.rateBps` | > 200 | > 300 |
| `TRADE_DURATION_MEDIAN` | 완료 거래 `completed_at - created_at` 중앙값 (`percentile_cont(0.5)`) | 직전 대비 +50% | — |
| `TRANSFER_STUCK` | M2 `stuck.transferOver30m.count` (지금 값) | — | ≥ 1 |

기준값은 서버 상수(`dashboards/dashboard-thresholds.ts`)로 두고 응답에 함께 준다 (D-10 가정). 바뀌면 프론트 수정 없이 반영된다. `TRANSFER_STUCK` 위험은 `max: 0`(1건부터), 수요/공급 주의는 `min: 5000, max: 20000`.

추가 필드:

- `funnel`: 기간 내 생성된 구매 주문 코호트 기준 (지금 상태까지) — `buyOrders` → `matched`(거래 요청 **또는 거래**가 생김 — 요청 없이 거래가 된 경로에서도 단계가 줄지 않게) → `tradeCreated` → `paymentReported`(`buyer_reported_paid_at` 있음) → `completed`. 각 단계 건수만 주고 전환율은 프론트.
- `stageMedians`: 기간 내 완료 거래의 `createdToReported` · `reportedToConfirmed` · `confirmedToCompleted` 중앙값 초 `{ value, previous }` (`buyer_reported_paid_at`, `seller_confirmed_at`, `completed_at`, 시각이 비면 그 단계 표본에서 뺀다).
- `matchAttempts`: 참고용 매칭 시도 수(추천 제외) `{ value, previous }`.

### 3.5 M5 `breakdowns`

목록은 모두 `[{ key, count, coinAmount? }]` 형태. 정렬은 건수 내림차순, 같으면 `key` 순. `key`는 원문(라벨은 프론트), 값이 없으면 `UNKNOWN`. `coinAmount`는 거래·요청 금액이 있는 분류(취소·분쟁 사유·분쟁 결말·요청 결말·거래 경로)에만 준다. 목록 7개는 SQL 한 번(`UNION ALL`)으로 받는다.

| 필드 | 원본 |
|---|---|
| `tradeCancellationReasons` | `trades.cancellation_reason` (문자열 그대로, 없으면 `UNKNOWN`) · `cancelled_at ∈ 기간` |
| `disputeReasons` | `trade_disputes.reason_code` · `requested_at ∈ 기간` |
| `disputeResolutions` | `trade_disputes.resolution` · `resolved_at ∈ 기간` |
| `matchFailureReasons` | `matching_attempts.reason_code` where `result = NO_MATCH` · `attempted_at ∈ 기간` |
| `sellerRejectionReasons` | `trade_requests.rejection_reason_code` where `REJECTED` · `rejected_at ∈ 기간` |
| `tradeRequestOutcomes` | 기간 내 생성된 요청의 **지금** `trade_requests.status` (`ACCEPTED`·`REJECTED`·`EXPIRED`·`CANCELLED_BY_BUYER`, 아직 결말이 없으면 `PENDING_SELLER`) · `created_at ∈ 기간` · 금액은 `requested_coin_amount` |
| `tradeOrigins` | 완료 거래 ⨝ `trade_requests.origin` (`MATCHING`·`MARKET`). `trade_request_id` 없는 거래는 `LEGACY` |
| `disputeHandling` | `{ resolveMedianSeconds, unassignedMedianSeconds }` 각각 `{ value, previous }` — `resolved_at - requested_at`(기간 내 해결 건), `assigned_at - requested_at`(기간 내 접수·배정된 건) 중앙값 |
| `repeatDisputeMembers` | `{ value, previous }` — 기간 내 접수 분쟁 2건 이상에 걸린 회원 수 (구매자·판매자 모두 셈) |

### 3.6 M6 `top`

| 파라미터 | 값 |
|---|---|
| `rank` | `BUY` (완료 구매 금액) · `SELL` (완료 판매 금액) · `DISPUTE` (관련 분쟁 건수) · `CANCEL` (관련 취소 건수) |
| `limit` | 1~50, 기본 10 |

```json
{ "range": {}, "asOf": "…", "rank": "BUY",
  "items": [ { "userId": "…", "name": "홍길동", "loginId": "buyer01", "count": 12, "coinAmount": "360000", "firstTradeInRange": false } ],
  "newTraders": 7 }
```

`newTraders`: 기간 내 **첫** 완료 거래가 있는 회원 수 (그 이전 완료 거래 없음, 구매·판매 무관).

- 금액은 거래 Coin. `DISPUTE`(`requested_at`)·`CANCEL`(`cancelled_at`)은 구매자·판매자 **둘 다** 센다. `BUY`·`SELL`은 완료(`completed_at`).
- 정렬: `BUY`·`SELL`은 금액 → 건수, `DISPUTE`·`CANCEL`은 건수 → 금액 내림차순, 같으면 `userId` (결과 고정). 금액은 숫자로 비교한다.
- `name`은 `user_profiles.name`, 프로필이 없으면 `null`. `firstTradeInRange`: 그 회원의 첫 완료 거래가 이 기간 안.
- `limit` 1~50 밖이면 `VALIDATION_ERROR`.

---

## 4. 업체 대시보드 (`/admin/dashboards/partners`) — 리더·SYS_ADMIN

| # | 경로 | 기간 | 내용 (설계 §1.2) |
|---|---|---|---|
| P1 | `GET /summary?period&date&partnerId?` | 기간 | A 수익(분해 포함) · C 전환 규모 · D 전환율 |
| P2 | `GET /receivables` | 스냅샷 | B 받을 돈 (업체별) |
| P3 | `GET /series?bucket&from&to&partnerId?` | 추이 | 버킷별 수수료·원금·건수 |
| P4 | `GET /ranking?period&date&sort` | 기간 | 업체별 표 + 합계 행 |
| P5 | `GET /integrity` | 스냅샷 | E 수익 누락·정책 감시 |
| P6 | `GET /rates` | 스냅샷 | G 업체별 지금 요율 |
| P7 | `GET /limited-policies?period&date` | 기간 | G 기간 한정 정책 · 비용 · 효과 |
| P8 | `GET /admin/partners/:partnerId/dashboard` | — | **기존** 업체 하나 요약 — §4.8로 확장 |
| P9 | `GET /jobs` | 스냅샷 | 지급 작업 이상 (AD-8) — §4.9 |

`partnerId?`를 주면 그 업체만, 없으면 전체. 업체 상태와 관계없이(`TERMINATED` 포함) 기간 내 발생분은 센다.

### 4.1 수익 계산 기준 (P1·P4·P7 공통)

```
실제 발생 수수료 = Σ partner_fee_accruals.total_fee_amount
                  where status <> 'VOID' and accrued_at ∈ 기간
계약 기준 수수료 = Σ 건별 contractFee(row)
프로모션 할인   = 계약 기준 − 실제   (row 정책이 계약이면 contractFee = total_fee_amount → 0)
```

`contractFee(row)` — row의 정책 `p = fee_policy_id`:

1. `p.is_active = true AND p.effective_to IS NULL` → **계약 건**. `contractFee = total_fee_amount`.
2. `p.is_active = true AND p.effective_to IS NOT NULL` → **기간 한정 건**. 같은 `partner_id`에서 `accrued_at` 시각에 유효했던 계약 정책 `c`를 고른다:
   - `c.is_active = true AND c.effective_to IS NULL AND c.effective_from <= row.accrued_at`
   - `c.fee_target = row.exchange_type` 우선, 없으면 `c.fee_target = 'ALL'`, 그 안에서 `effective_from` 늦은 것 (서버 `selectApplicableFeePolicy`와 같은 순서)
   - `contractFee = calculateTotalFee({ grossAmount, feeRateBps: c.fee_rate_bps, fixedFeeAmount: c.fixed_fee_amount, roundingRule: c.rounding_rule }).totalFeeAmount` — **`partners/utils/partner-fee.util.ts`를 그대로 재사용**(같은 반올림·고정 수수료). 그래서 기간 한정 건은 SQL로 계약 정책까지 붙여 가져온 뒤 **앱에서 계산·합산**한다(SQL로 반올림을 다시 구현하지 않는다).
   - `c` 없음 → **계산 불가** 건. 할인 합에서 빼고 `promotionDiscountUnknown`에 건수·원금만 센다.
3. `p.is_active = false` → **구분 불가** 건 (비활성화 시 `effective_to`가 채워져 계약/프로모션을 알 수 없다). 할인 0으로 보고 `unclassified`에 건수·원금·수수료를 따로 센다.

구현: 기간 내 기간 한정 건만 `LATERAL` 서브쿼리로 계약 정책을 찾는다 (`ix_partner_fee_policies_partner_active` 사용). 기간 한정 건은 전체의 일부라 v1 실시간으로 충분하다고 본다.

**실효 수수료율** `effectiveRateBps = 실제 × 10000 / Σgross_amount` (정수 버림). 전체 값은 업체 구성에 따라 움직이는 **가중 평균**이라 응답에 `weighted: true`를 붙인다.

### 4.2 P1 `summary`

| 필드 | 계산 |
|---|---|
| `fees.accrued` · `byType.CHARGE/REDEEM` | §4.1 실제 |
| `fees.contractBasis` · `promotionDiscount` · `promotionDiscountUnknown` · `unclassified` | §4.1 |
| `fees.limitedPolicyShare` | 기간 한정 건의 `grossAmount`·`fee` 합 |
| `fees.percentagePart` · `fixedPart` | `Σpercentage_fee_amount` · `Σfixed_fee_amount` |
| `fees.voided` | `status = VOID` 합 (`accrued_at ∈ 기간`) |
| `fees.effectiveRateBps` | §4.1 |
| `fees.avgFeePerExchange` | 실제 / 발생 건수 (bigint 나눗셈, 버림) |
| `exchanges.<TYPE>.completed` | `partner_exchanges` `COMPLETED`, `completed_at ∈ 기간`, `exchange_type`별 `COUNT`·`SUM(amount)` |
| `exchanges.<TYPE>.failed` | `FAILED_CONFIRMED`, `failed_at ∈ 기간` |
| `exchanges.<TYPE>.reconciliationRequired` | **지금** `RECONCILIATION_REQUIRED` 건수·원금 (스냅샷, 기간 무관) |
| `exchanges.netFlow` | 충전 원금 − 환전 원금 (음수 가능, 문자열) |
| `exchanges.durationMedianSeconds` | 완료 건 `completed_at - requested_at` 중앙값 |
| `intents` | `partner_payment_intents.created_at ∈ 기간` 코호트의 최종 상태별 건수: `created`(전체) · `authorized`(`authorized_at` 있음) · `completed` · `expired` · `cancelled` · `failed` |
| `intents.missedFeeEstimate` | `EXPIRED`·`CANCELLED`·`FAILED` Intent의 `fee_amount` 합 (`fee_amount` null이면 0). **추정** |
| `users.active` | 기간 내 완료 전환의 `user_id` 고유 수 |
| `users.linkedTotal` · `newLinks` | 지금 `user_partner_links.status = ACTIVE` 수 · `linked_at ∈ 기간` |

```json
{
  "range": {}, "previousRange": {}, "asOf": "…", "partnerId": null,
  "fees": {
    "accrued": { "value": "41150", "previous": "41100" },
    "byType": { "CHARGE": "23250", "REDEEM": "17900" },
    "contractBasis": { "value": "44780", "previous": "42300" },
    "promotionDiscount": { "value": "3630", "previous": "1200" },
    "promotionDiscountUnknown": { "count": 0, "grossAmount": "0" },
    "unclassified": { "count": 0, "grossAmount": "0", "fee": "0" },
    "limitedPolicyShare": { "grossAmount": "1210000", "fee": "3630" },
    "percentagePart": "41150", "fixedPart": "0",
    "voided": { "value": "700", "previous": "0" },
    "effectiveRateBps": { "value": 59, "previous": 63, "weighted": true },
    "avgFeePerExchange": { "value": "124", "previous": "130" }
  },
  "exchanges": {
    "CHARGE": { "completedCount": { "value": 210, "previous": 190 }, "completedAmount": { "value": "4300000", "previous": "3900000" }, "failedCount": { "value": 6, "previous": 4 }, "reconciliationRequired": { "count": 2, "amount": "50000" } },
    "REDEEM": { "completedCount": { "value": 120, "previous": 130 }, "completedAmount": { "value": "2590000", "previous": "2800000" }, "failedCount": { "value": 3, "previous": 2 }, "reconciliationRequired": { "count": 0, "amount": "0" } },
    "netFlow": { "value": "1710000", "previous": "1100000" },
    "durationMedianSeconds": { "value": 4, "previous": 5 }
  },
  "intents": { "created": 380, "authorized": 352, "completed": 330, "expired": 31, "cancelled": 12, "failed": 7, "missedFeeEstimate": "3200" },
  "users": { "active": { "value": 402, "previous": 380 }, "linkedTotal": 1290, "newLinks": { "value": 88, "previous": 70 } }
}
```

### 4.3 P2 `receivables` (지금 기준)

업체별 미정산(`ACCRUED`)과 정산서 미납을 나눠 본다(v0.9, AD-7 B). 정렬: 미정산 금액 내림차순.

| 필드 | 뜻 |
|---|---|
| `accrued` · `count` · `oldestAccruedAt` | `ACCRUED` 수수료 전체(정산서에 들어갔지만 아직 `PAID`가 아닌 것 포함) |
| `unbilledAmount` · `unbilledCount` | 그중 유효 정산서 항목이 없는 것 — 다음 정산서로 갈 금액 |
| `currentDue` | 이번 정산금: 가장 최근(`period_end`) 유효 정산서의 `total − paid` |
| `priorDue` | 기존 미납금: 그보다 앞선 유효 정산서들의 `total − paid` |
| `totalDue` | 전체 미납금 = `currentDue + priorDue` |
| `overdueAmount` · `earliestDueAt` | 잔액이 남은 정산서 중 `due_at < now` 합계, 가장 이른 기한 |
| `settledTotal` | 기간 무관 누적 `SETTLED` |
| `settlementCycle` · `requiresReview` | 업체 정산 정책(`partner_settlement_policies.is_current`). 정책 행 없으면 `null` · `false` |

`total`: `accrued`, `count`, `unbilledAmount`, `currentDue`, `priorDue`, `totalDue`, `overdueAmount`.

```json
{ "asOf": "…", "total": { "accrued": "132400", "count": 1061, "unbilledAmount": "8400", "currentDue": "41000", "priorDue": "12000", "totalDue": "53000", "overdueAmount": "12000" },
  "items": [ { "partnerId": "…", "partnerName": "에이샵", "accrued": "41200", "count": 330, "oldestAccruedAt": "2026-11-30T03:00:00.000Z",
    "unbilledAmount": "3200", "unbilledCount": 21, "currentDue": "38000", "priorDue": "0", "totalDue": "38000", "overdueAmount": "0",
    "earliestDueAt": "2026-12-14T15:00:00.000Z", "settledTotal": "520000", "settlementCycle": "DAILY", "requiresReview": false } ] }
```

발생 행(`ACCRUED`·`SETTLED`)도 유효 정산서도 없는 업체는 목록에 없다. 수수료 정책의 `settlement_cycle`은 더 보지 않는다(Deprecated).

### 4.4 P3 `series`

버킷마다 `feeCharge` · `feeRedeem` · `promotionDiscount` · `grossCharge` · `grossRedeem` · `countCharge` · `countRedeem`. 수수료는 `accrued_at`(VOID 제외), 원금·건수는 전환 `completed_at` 기준.

```json
{ "bucket": "DAY", "from": "2026-12-07", "to": "2026-12-09", "timezone": "Asia/Seoul", "asOf": "…", "partnerId": null,
  "items": [ { "key": "2026-12-08", "feeCharge": "30", "feeRedeem": "0", "promotionDiscount": "30", "grossCharge": "10000", "grossRedeem": "0", "countCharge": 1, "countRedeem": 0 } ] }
```

- `key` = 버킷 첫 날(KST). `from`·`to`를 포함하는 버킷 전체를 덮고, 빈 버킷도 0으로 채운다 (§2.3 칸 수 상한).
- `partnerId`를 주면 그 업체만.

### 4.5 P4 `ranking`

| 파라미터 | 값 |
|---|---|
| `sort` | `FEE`(기본) · `GROSS` · `FAILURE_RATE` · `DISCOUNT` |

행(업체마다): `partnerId` · `partnerName` · `partnerStatus` · `rates { CHARGE, REDEEM }`(P6 한 칸과 같음) · `charge`/`redeem` `{ count, amount }` · `fee` · `effectiveRateBps` · `promotionDiscount` · `failedCount` · `feeShareBps`(전체 수수료 대비) · `completionRateBps`(완료 / (완료+실패)) · `reconciliationRequired { count, amount }`(지금 기준) · `creditUsageBps`(음수 잔액 / 마이너스 한도, 잔액 0 이상이면 0, 한도 0이면 `null`). 기간 내 전환·수수료가 하나도 없는 `ACTIVE` 업체도 0으로 포함하고, 그 밖의 상태는 실적이 있을 때만 넣는다. 응답 `total`은 같은 수치의 합계 행 (실효 요율·완료율은 가중).

- 정렬은 내림차순, 같으면 업체 이름 순. `FAILURE_RATE`는 `10000 − completionRateBps`, 분모 0(`null`)은 맨 뒤.
- 비율은 분모가 0이면 `null`.

### 4.6 P5 `integrity` (지금 기준)

`checks[]`: `{ id, level, count, items: [{ partnerId, partnerName, target?, refIds[] }] }`. `refIds`는 목록 링크용 최대 20개.

| `id` | 계산 | `level` |
|---|---|---|
| `FEE_MISSING` | `partner_exchanges.status = COMPLETED` 인데 `partner_fee_accruals`(`partner_exchange_id` unique) 없음. 최근 90일 완료분 | `CRITICAL` |
| `NO_POLICY_NOW` | `ACTIVE` 업체 × (`CHARGE`,`REDEEM`) 중 지금 적용할 정책 없음 (서버 실행 규칙과 같은 선택: 활성 · 유효 기간 · 대상 일치 → '전체' · 시작 늦은 것 → 늦게 만든 것). `SUSPENDED`는 정책 감시만, 적용 정책 없음 계열은 보지 않는다 | `CRITICAL` |
| `NO_POLICY_SOON` | 7일 안에 `effective_to`가 오는 정책 뒤에 같은 대상 적용 정책 없음 | `CRITICAL` |
| `CALC_MISMATCH` | 발생 행 `total ≠ percentage + fixed`, 또는 `fee_rate_bps ≠ 연결 정책 fee_rate_bps` (최근 90일) | `CRITICAL` |
| `SHADOWED_POLICY` | **기간 한정** `ALL` 정책(끝나지 않음) 기간에 같은 업체의 대상 일치 활성 정책이 겹침 — 그 대상에는 프로모션이 안 들어간다. 계약끼리(충전 전용 계약 + '전체' 계약으로 환전 커버)는 정상 구성이라 보지 않는다 | `WARNING` |
| `ZERO_RATE_CONTRACT` | 활성 · `effective_to IS NULL` · `fee_rate_bps = 0 AND fixed_fee_amount = 0` | `CRITICAL` (D-16) |
| `LIMITED_ABOVE_CONTRACT` | 활성 기간 한정 정책 요율 > 같은 대상 계약 요율 | `WARNING` |
| `LIMITED_ENDING_SOON` | 활성 기간 한정 정책 `effective_to ∈ [now, now+7일)` | `INFO` |
| `SETTLEMENT_POLICY_REVIEW` | `ACTIVE`·`SUSPENDED` 업체의 지금 정산 정책이 `requires_review` (이관 때 CHARGE/REDEEM 정산 값 충돌). `refIds` = 정책 id. 어드민은 업체 정산 탭으로 보낸다 | `WARNING` |

이상이 없으면 `checks: []` — 프론트는 '이상 없음' 한 줄.

### 4.7 P6 `rates` · P7 `limited-policies`

P6 — `ACTIVE`·`SUSPENDED` 업체마다 대상 `CHARGE`·`REDEEM` 각각:

```json
{ "partnerId": "…", "partnerName": "에이샵",
  "CHARGE": { "policyId": "…", "rateBps": 30, "fixedFee": "0", "limited": true, "effectiveTo": "2026-12-31T14:59:59.000Z", "contractRateBps": 60, "afterRateBps": 60 },
  "REDEEM": { "policyId": "…", "rateBps": 70, "fixedFee": "0", "limited": false, "effectiveTo": null, "contractRateBps": 70, "afterRateBps": null } }
```

- 지금 적용 = `selectApplicableFeePolicy(partnerId, target, now)`. 없으면 그 대상 `null` (P5 `NO_POLICY_NOW`).
- `contractRateBps` = §4.1 규칙의 지금 계약 정책. `afterRateBps` = 기간 한정이면 `effective_to` 시각의 적용 정책 요율, 없으면 `null`.

P7 — 기간과 겹치는 기간 한정 정책(활성 + `effective_to` 있음) 목록, 끝나는 순: `policyId` · `partnerId` · `partnerName` · `target` · `rateBps` · `contractRates`(정책 **시작 시각**의 대상별 계약 요율 `{ CHARGE?, REDEEM? }` — `ALL` 정책은 두 대상, 계약 없으면 `null`) · `effectiveFrom` · `effectiveTo` · `remainingDays`(올림, 끝났으면 0) · `reason`(정책 생성 감사 로그 `CREATE_PARTNER_FEE_POLICY`의 사유, 없으면 `null`) · `fee`(그 정책 발생 수수료, 기간 내) · `cost`(그 정책 발생 건의 §4.1 할인 합, 기간 내) · `unknownCount` · `effect { during, before }`(**참고**: 정책 시작 ~ min(끝, 지금) 완료 원금·건수 vs 바로 앞 같은 길이 기간 — 같은 업체·대상. 인과가 아니다).

### 4.8 P8 업체 하나 (`GET /admin/partners/:partnerId/dashboard`, 기존)

- **지금:** UTC 하루 기준(`partner-portal.service.ts` `utcDayBounds`) — 업체 포털 `/partner/dashboard`도 같은 함수.
- **변경:** D-2에 맞춰 **KST 하루**로 바꾼다 (두 응답 모두). 응답 모양은 유지하고 `timezone: "Asia/Seoul"`을 추가한다. 어드민 업체 360의 'UTC 기준' 안내 문구는 함께 지운다.
- 업체 대시보드 패널(설계 §3.4 업체 하나 패널)은 P1·P5·P6을 `partnerId`로 불러 채운다 — P8을 키우지 않는다.

---

### 4.9 P9 `jobs` (지금 기준 · AD-8)

끝나지 않은 거래(`partner_exchanges.status` ∉ `COMPLETED`, `FAILED_CONFIRMED`)의 지급 job만 업체별로 센다. 끝난 거래에 남은 `FAILED` job은 운영이 이미 처리한 것으로 보고 뺀다.

| `kind` | 조건 | 화면 이름 |
|---|---|---|
| `FAILED` | job `FAILED` (예: `JOB_TYPE_MISMATCH`) — 자동 재시도 없음 | 멈춤 |
| `MANUAL_REVIEW` | job `MANUAL_REVIEW` — 대사 대기 저빈도 재조회 | 업체 결과 확인 대기 |
| `RETRYING` | job `PENDING`·`CLAIMED` + `last_error_code = WORKER_EXCEPTION` + `attempt_count ≥ 3` | 오류 반복 |
| `PAUSED` | job `PAUSED` — 긴급 중단(의도된 정지) | 긴급 중단 보류 |

```json
{ "asOf": "…", "total": { "failed": 1, "manualReview": 1, "retrying": 1, "paused": 2 },
  "items": [ { "partnerId": "…", "partnerName": "비마켓", "failed": 1, "manualReview": 1, "retrying": 1, "paused": 0,
    "oldestSince": "…", "refs": [ { "exchangeId": "…", "jobId": "…", "kind": "FAILED", "lastErrorCode": "JOB_TYPE_MISMATCH", "attemptCount": 1, "since": "…" } ] } ] }
```

`since`·`oldestSince`는 job `updated_at`(마지막 변경). `refs`는 오래된 순 최대 20건. 정렬: 손대야 할 작업(`failed + manualReview + retrying`) 많은 순 → 긴급 중단 보류 많은 순 → 업체 이름. 이상이 없으면 `items: []`.

알림 `PARTNER_EXCHANGE_JOB_ABNORMAL`(워커 발송, 거래당 1건)은 종류 불일치와 **예외가 연달아** 난 경우(직전 시도도 예외 + 이번이 3번째 이상)만 보낸다. 표의 `RETRYING`은 최근 시도가 예외인 것만 보므로 알림보다 조금 넓다.

## 5. 구현 메모

- 읽기 전용 SQL은 `dataSource.query` 또는 QueryBuilder `getRawMany`. bigint는 `::text`로 받아 문자열 그대로 내려준다 (JS number 변환 금지).
- 중앙값: `percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch from …))` → 정수 버림.
- KST 경계 유틸 `kstRange(period, date)` · `kstBuckets(bucket, from, to)` 하나로 모은다 (`src/common/utils/kst-range.util.ts`). P8 변경도 이 유틸을 쓴다.
- 직전 기간은 같은 쿼리를 구간만 바꿔 한 번 더 — 한 SQL에서 `FILTER (WHERE …)`로 두 구간을 같이 세도 된다.
- 테스트: 경계 유틸 단위 테스트(월말·주 경계·KST 자정 직전/직후) + §4.1 `contractFee` 단위 테스트(계약 건 / 기간 한정 건 / 계약 없음 / 비활성 정책 / 대상 `ALL` 대체) + 통합 테스트 P1·M1 각 1개.

## 6. 인덱스 · 성능

지금 인덱스로 부족한 기간 조건 (추가 마이그레이션 후보 — 측정 후 결정):

| 테이블 | 후보 인덱스 | 쓰는 곳 |
|---|---|---|
| `trades` | `(completed_at) WHERE status = 'COMPLETED'` · `(created_at)` · `(cancelled_at)` | M1·M3·M4 |
| `buy_orders` · `sell_orders` | `(created_at)` · `buy_orders (expired_at)` | M1 |
| `matching_attempts` | `(attempted_at)` | M4·M5 |
| `trade_disputes` | `(requested_at)` · `(resolved_at)` | M1·M5 |
| `trade_events` | `(event_code, created_at)` | M1 기한 초과 |
| `partner_exchanges` | `(completed_at) WHERE status = 'COMPLETED'` | P1·P3·P4 |
| `partner_fee_accruals` | `(accrued_at)` (업체 무관 전체 조회) — 업체별은 `ix_partner_fee_accruals_partner_accrued` 있음 | P1·P3 |
| `partner_payment_intents` | `(created_at)` — 업체별은 `ix_partner_payment_intents_partner_created` 있음 | P1 |

v2: p95 > 1초면 `daily_member_stats` · `daily_partner_stats`(KST 날짜 × 지표, 매일 01:00 전날 확정 + 당일분 실시간 합산).

## 7. 구현 순서

1. ✅ `kst-range` 유틸 + 테스트 → P8 KST 전환 (응답에 `timezone`·`todayDate` 추가, 업체 포털과 함께)
2. 업체: ✅ P1 (`dashboards/partner-dashboard.service.ts`, 통합 테스트 `d1-partner-dashboard-summary`) → ✅ P5 · P6 (정책 타임라인 `utils/fee-policy-timeline.util.ts`, 통합 테스트 `d2-partner-dashboard-integrity-rates`) → ✅ P4 → ✅ P2 → ✅ P3 → ✅ P7 (통합 테스트 `d3-partner-dashboard-ranking-series`)
3. 회원: ✅ M1 (`dashboards/member-dashboard.service.ts`, 통합 테스트 `d4-member-dashboard-summary`) → ✅ M2 (통합 테스트 `d5-member-dashboard-live`) → ✅ M4 (`d6-member-dashboard-health`, 판정 `utils/dashboard-signal.util.ts`) → ✅ M5 (`d7-member-dashboard-breakdowns`) → ✅ M3 (`d8-member-dashboard-series`) → ✅ M6 (`d9-member-dashboard-top`)
4. brit-admin: 설계 §3 화면 (업체 → 회원), mock 모드 동시 작성

## 8. 변경 이력

| 날짜 | 내용 |
|---|---|
| 2026-12-11 | v0.9 — AD-7 B. P2 `receivables`를 미정산(`unbilled*`)·이번 정산금·기존 미납·전체 미납·연체로 나누고 `settlementCycle`을 업체 정산 정책에서 읽는다. P5에 `SETTLEMENT_POLICY_REVIEW` 추가 |
| 2026-12-10 | v0.8 — P9 `jobs`(지급 작업 이상, AD-8) 추가 |
| 2026-12-09 | v0.7 — M6 구현으로 회원·업체 API 전부 완료. `rank`에 `CANCEL` 반영, 정렬·동률 규칙과 `name` null 명시 |
| 2026-12-09 | v0.6.2 — M3 구현. 추이 응답 머리(`DashboardSeriesMetaDto`)·버킷 키 SQL을 P3와 공용화, 추이 쿼리 DTO를 회원 공용/업체(`partnerId`)로 분리 |
| 2026-12-09 | v0.6.1 — M5 구현. 요청 결말에 `PENDING_SELLER` 포함(생성 코호트의 지금 상태), 분쟁 처리 시간·반복 분쟁 회원을 `{ value, previous }`로, `coinAmount` 대상 명시 |
| 2026-12-09 | v0.6 — M4 구현. 신호 모양을 `unit`·`value`·`threshold { warning, critical }`(각 `min`·`max`·`maxRatioToPreviousBps`)로 확정, 퍼널 `matched`에 거래 직행 포함, `stageMedians`를 `{ value, previous }`로, `matchAttempts` 추가 |
| 2026-12-09 | v0.5.2 — M2 구현. 30분 기준을 `asOf`에 묶고 관련 id 상한을 P5와 같은 상수로 |
| 2026-12-09 | v0.5.1 — M1 구현. 회원 대시보드는 활성 관리자 전원(리더 제한 없음, D-1). 비율 계산 `utils/ratio.util.ts` 공용화 |
| 2026-12-09 | v0.5 — P4·P2·P3·P7 구현. P4 행 이름을 P6와 맞춤(`partnerName`·`partnerStatus`), `failedCount`·`reconciliationRequired { count, amount }` 명시. P7 `contractRateBps` → 대상별 `contractRates`(`ALL` 정책은 두 대상), `fee` 추가. P3 응답 모양 확정 |
| 2026-12-09 | v0.4 — P5·P6 구현. `SHADOWED_POLICY`를 기간 한정 '전체' 정책만으로 좁힘(계약끼리는 정상 구성). 정책 선택에 '늦게 만든 것' 동률 규칙 반영(P1 계약 조회 포함) |
| 2026-12-09 | v0.3 — 구현 반영: `expired_at`, KST 유틸·P8 전환, P1. `ALL`의 `from`은 null로 확정. P1 응답 이름 확정(`completedCount`·`completedAmount`·`failedCount`, `avgFeePerExchange`는 건이 없으면 null) |
| 2026-12-09 | v0.2 — `buy_orders.expired_at` 추가로 만료 건수를 근사 대신 정확히 센다. 서버 캐시 제거(v1), 집계는 `DataSource` 읽기 전용 SQL · `calculateTotalFee` 재사용 |
| 2026-12-09 | v0.1 — 설계 문서 v0.6 §2를 계약으로 옮김. 엔티티·enum·인덱스 실측 반영(`trade_requests.rejection_reason_code`, `partner_coin_wallets`, 업체 포털·어드민 업체 요약이 UTC인 점 등). 오류 코드 `DASHBOARD_INVALID_PERIOD`·`DASHBOARD_RANGE_TOO_LARGE` 신규, 업체 대시보드 `FORBIDDEN` |
