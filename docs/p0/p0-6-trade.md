# P0-6 Trade 진행

매칭된 Trade를 현금 입금 선언 → 판매자 확인 → Coin 원장 이전 → `COMPLETED`까지 닫는다. 분쟁 **처리**는 P0-7. 여기선 판매자 확인 timeout 시 `DISPUTED` 진입만.

## 목표

```text
WAITING_BUYER_PAYMENT
  ├ 입금 선언 → WAITING_SELLER_CONFIRMATION → 확인 → COIN_TRANSFERRING → COMPLETED
  ├ timeout → PAYMENT_TIMEOUT → (late report | admin ack) 또는 mark-unpaid → CANCELLED
  └ 입금 전 cancel → CANCELLED
WAITING_SELLER_CONFIRMATION
  ├ 판매자 timeout → DISPUTED (+ trade_disputes)
  ├ 쌍방취소 4단계 → CANCELLED
  └ **B2:** `CANCELLATION_REQUESTED` 이후 `confirm-payment` 거부 (`TRADE_CANNOT_CONFIRM_DURING_CANCELLATION`), `canConfirmPayment=false`
```

판매자 확인 ≠ 거래 완료. Coin이 구매자 Lot으로 옮겨야 `COMPLETED`.

## 핵심 파일

| 역할 | 경로 |
|---|---|
| 사용자 HTTP | `src/modules/trades/trades.controller.ts` |
| 관리자 HTTP | `admin-trades.controller.ts` |
| 도메인 | `trade.service.ts` (생성 + progression. UseCase 클래스 없음) |
| Worker | `trade.worker.ts` |
| Coin 소비 | `CoinService.consumeLockedSellableInTransaction` |
| 분쟁 행 | `infrastructure/entities/trade-dispute.entity.ts` |
| 예외 | `exceptions/trade.exceptions.ts` |
| 이벤트 코드 | `domain/enums/trade-event-code.enum.ts` |
| 거래 소켓 | `realtime/trade.gateway.ts` (namespace `/trades`) |
| 발행 | `realtime/trade-realtime.publisher.ts` |
| 프론트 수신 | `brit-front` `useTradeDetail` → `useTradeServerSync` |

## API (`/v1`)

사용자 (당사자만):

| Method | Path | 주체 |
|---|---|---|
| GET | `/trades`, `/trades/:id` | 목록/상세. `actions` 포함. 목록 `dispute`는 P0-7 |
| POST | `/trades/:id/payment-report` | 구매자. `PAYMENT_TIMEOUT`에서도 late 허용 |
| POST | `/trades/:id/confirm-payment` | 판매자 |
| POST | `/trades/:id/cancel` | 입금 전만 |
| POST | `/trades/:id/cancellation-request` | 입금 후 당사자 |
| POST | `/trades/:id/cancellation-agreement` | 상대 |
| POST | `/trades/:id/refund-report` | 판매자 현금 반환 선언 |
| POST | `/trades/:id/refund-confirm` | 구매자 환수 확인 → CANCELLED |
| POST | `/trades/:id/mark-unpaid` | 판매자, PAYMENT_TIMEOUT만 |

관리자:

- `GET /admin/trades`, `GET /admin/trades/:id` (events, lots, dispute, 계좌 스냅샷)
  - 계좌 스냅샷 `sellerBankAccount`는 **전체 `accountNumber`** 와 `accountNumberMasked`를 함께 준다 (`GET /admin/disputes/:id`의 `trade.sellerBankAccount`도 같다). 운영자가 입금을 직접 대조하기 위해 모든 관리자에게 공개 (2026-12-08 결정, `p0-2-registration.md` 계좌번호 항목과 같은 기준). 로그·감사·알림에는 남기지 않는다.
- `GET /admin/trades` query: keyword / status / buyerUserId / sellerUserId / `partyUserId`(구매자·판매자 OR) / createdFrom / createdTo / isTimedOut. `partyUserId`는 인박스 Inspector 이력용.
- `POST /admin/trades/:id/acknowledge-late-payment`
- `POST /admin/trades/:id/mark-unpaid`

상세 `role`: BUYER면 `payment` (은행명·계좌 전문·dueAt). SELLER면 `payment: null`, 상대 닉네임 마스킹 (`이**`).  
`canOpenDispute`는 이번 단계 항상 `false`.

Idempotency-Key 없음. `Trade FOR UPDATE` + 상태. 같은 버튼 재클릭은 `alreadyReported` / `alreadyConfirmed` 성공.

## 코드 패턴

모든 write: Trade `pessimistic_write` 후 허용 상태인지 검사.

**confirm은 TX 2개**

1. TX A: `WAITING_SELLER_CONFIRMATION` → `COIN_TRANSFERRING` + events
2. TX B: `transferTradeCoin` 전체 원장. 실패해도 confirm은 200 + `COIN_TRANSFERRING`. Worker가 2초 후 재시도.

TX B 안에서 (한 트랜잭션, 중간 실패 시 전부 rollback):

- Trade COMPLETED면 즉시 반환 (멱등)
- Seller lot `locked↓ consumed↑`, wallet `lockedSellable↓` only
- Buyer 새 Lot `P2P_PURCHASE`, `is_sellable=true`, wallet `sellable↑`
- Ledger 같은 `transaction_id = trade.id`
- SellOrder `reserved↓ completed↑`, sell_order_coin_lots `consumed↑`
- BuyOrder `COMPLETED`
- `trade_coin_lots.transferred = allocated`

**취소 시 예약 해제**

- SellOrder가 살아 있으면: `reserved↓ remaining↑`, wallet 그대로, `returned_amount = allocated`
- SellOrder가 이미 `CANCELLED`면: 그 할당량을 `releaseSellable` (wallet locked→sellable)

**입금 전 cancel**

- 구매자: BuyOrder `CANCELLED`
- 판매자: BuyOrder를 `MATCHING` + `nextMatchableAt=now` (재매칭)

**Worker** (`TRADE_TIMEOUT_INTERVAL_MS = 2000`, `isRunning`): buyer timeout → seller timeout → transfer recovery. 건별 `FOR UPDATE SKIP LOCKED`. Redis/Bull 없음. `COIN_TRANSFERRING` 재처리는 `coin_transfer_started_at` 후 `TRANSFER_RECOVERY_MIN_AGE_MS`(2s)가 지나야 한다.

## 실시간

쓰기는 REST. 소켓은 "이 거래가 바뀌었다"는 신호만 보낸다. 화면 데이터(`payment`, `actions`, 계좌)는 항상 `GET /trades/:id`다.

| | |
|---|---|
| namespace | `/trades` |
| 이벤트 | `trade.updated` `{ tradeId, status, buyerUserId, sellerUserId }` |
| 인증 | namespace 미들웨어(`common/realtime/socket-auth.ts`). `/trades` `/orders` `/disputes` 공통. 실패하면 `connect_error` message `UNAUTHORIZED` → 클라이언트가 토큰 갱신 후 재연결 |
| 세션 폐기 | `RealtimeSessionRegistry`가 연결된 소켓을 세션(sid)별로 들고 15초마다 `user_sessions`가 아직 ACTIVE인지 확인한다. 로그아웃·전체 로그아웃·정지·refresh 재사용 감지 등으로 폐기된 세션의 소켓은 서버가 끊는다(상태 복구 대상 아님, 재연결 시 handshake 재인증) |
| 방 | 인증 뒤 `user:{userId}` 자동 join. 클라이언트 join 메시지 없음. 상태 복구로 붙은 연결은 방이 복원돼 다시 join하지 않음 |
| emit | TX 커밋 뒤 `publishTradeUpdated`. 트랜잭션 안에서는 보내지 않음 |
| 수신 | 거래 상세가 열려 있을 때만. `tradeId`가 같으면 GET 한 번 |

발행 지점: 사용자 write 성공 반환 직전, 관리자 분쟁 오픈·해결, Worker의 입금 타임아웃·판매자 확인 타임아웃·코인 이전 복구. 새 상태 전이는 커밋 뒤에 `publishTradeUpdated(tradeId)`를 호출한다. 빼먹으면 그 전이만 화면이 멈춘다.

끊김 복구는 두 겹이다.

1. 서버 `connectionStateRecovery`(`BritIoAdapter`, 2분): 짧은 끊김 동안 놓친 이벤트를 재연결 시 다시 보낸다. 단일 서버 운영 전제(메모리 adapter). 서버가 죽으면 모든 소켓이 끊기고 재연결이 복구 실패로 처리돼 2번 resync가 돈다. 그래서 커밋 뒤·발행 전에 프로세스가 죽어 잃은 신호도 별도 outbox 없이 다시 맞춰진다. 인스턴스를 늘리면 Redis Streams adapter, 신호 합치기·세션 레지스트리 공유가 필요하다.
2. 클라이언트 resync: 복구에 실패한 재연결·앱 복귀·온라인 복귀 때 화면이 GET을 한 번 친다. 끊긴 동안에만 3초→30초 백오프로 GET과 재연결을 시도한다.

응답의 `updatedAt`은 마지막 상태 변경 시각이다. 클라이언트는 이보다 오래된 응답을 버린다. Gateway `attach` 전에 emit하면 버린다.

## 남은 HTTP 폴링

거래 상세·홈 진행 중 거래의 interval은 없다. 로그인 동안 `/trades`는 앱에서 한 번 연결하고, `trade.updated`가 오면 상세 또는 목록 GET을 한 번 친다. 그 밖의 GET은 첫 진입, resync, 서버 마감 시각(입금 기한·판매자 확인 기한) 직후 한 번뿐이다.

주문·신청·후보는 `/orders`다. 이벤트는 `buy-order.updated`, `sell-order.updated`, `trade-request.updated`, `matching.changed`. 본문은 GET. 1초 카운트다운은 시계라 그대로다. 상세는 [p0-4-orders.md](./p0-4-orders.md), [p0-5-matching.md](./p0-5-matching.md).

Trades는 주문 이벤트를 직접 보내지 않는다. 거래 완료로 주문 상태가 바뀌면 클라이언트가 `trade.updated`를 받아 주문 GET을 다시 친다.

## 예외

| code | HTTP | 언제 |
|---|---|---|
| `TRADE_NOT_FOUND` | 404 | (예전 409였음. 고쳤음) |
| `TRADE_ACCESS_DENIED` | 403 | 비당사자 |
| `TRADE_INVALID_STATUS` | 409 | 허용되지 않은 전이 |
| `TRADE_ONLY_BUYER_CAN_REPORT_PAYMENT` | 403 | |
| `TRADE_ONLY_SELLER_CAN_CONFIRM_PAYMENT` | 403 | |
| `TRADE_ONLY_SELLER_CAN_MARK_UNPAID` | 403 | |
| `TRADE_CANNOT_CANCEL_AFTER_PAYMENT` | 409 | 입금 후 단측 cancel |
| `TRADE_ALREADY_COMPLETED` / `TRADE_ALREADY_CANCELLED` | 409 | |
| `TRADE_COIN_TRANSFER_FAILED` | 500 | lot 없음 등 |
| `TRADE_DISPUTE_ALREADY_EXISTS` | 409 | timeout 시 분쟁 행 충돌 |
| `TRADE_INVALID_AMOUNT` / `TRADE_CREATION_FAILED` | 400/500 | 매칭 생성 시 |

`PAYMENT_TIMEOUT`에서 구매자 report는 예외가 아니라 late 성공 (`metadata.late: true`).

## 주의

1. **`PAYMENT_TIMEOUT`은 취소가 아니다.** Coin은 계속 reserved. 미입금은 `mark-unpaid`, 실제 입금은 late report 또는 admin ack.
2. `PAYMENT_TIMEOUT`에서 판매자가 `confirm-payment`를 바로 누르면 `TRADE_INVALID_STATUS`. 먼저 입금 사실을 상태 머신에 올려야 한다.
3. confirm API가 200이어도 status가 `COIN_TRANSFERRING`일 수 있다. `COMPLETED`는 소켓 신호 뒤 `GET /trades/:id`로 확인한다. 위 「실시간」.
4. TX A만 커밋되고 프로세스가 죽으면 Worker가 TX B를 돌린다. recovery 최소 경과 2s + Trade lock으로 confirm 직후 워커와 직렬화한다.
5. 완료 거래를 일반 API로 `CANCELLED`로 돌리지 말 것. 원장 역산이 아니라 분쟁/보정.
6. 쌍방취소는 테이블이 없다. `trade_events` 네 단계. 현금 환불은 오프라인. 시스템이 코인만 예약 해제한다.
7. 구매자 상세의 계좌번호는 스냅샷 **전문**(이체용). 로그에 찍지 말 것. 판매자 응답에는 계좌를 안 내려준다.
8. 거래 화면 데이터는 `GET /trades/:id` + `actions`다. 소켓은 그 GET을 언제 다시 칠지의 신호다. 거래 알림(입금 신고·철회·완료·취소·만료·분쟁)은 인앱 알림함 + outbox Web Push로 간다. 양쪽 당사자 알림은 사건 1건에 수신자 2건이다 ([p0-notifications.md](./p0-notifications.md)).
9. 분쟁 진입·판결은 **P0-7** ([p0-7-disputes.md](./p0-7-disputes.md)). Workbench(M2)·채팅 REST(M3) 완료. 증빙·매크로는 M4.
10. P2P로 받은 Coin은 다시 팔 수 있다 (`is_sellable=true`). 정책이 바뀌면 credit 호출부만 보면 된다.
11. **입금 신고·확인은 명예 시스템**이다. 은행 실입금 검증 없음. 정책·카피·운영: [trade-payment-honor-system.md](../../../brit-front/docs/process/trade-payment-honor-system.md) (B14).
