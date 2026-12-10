# PostgreSQL Integration (TQ-1 · TQ-2 · TQ-4)

개발 DB(`brit` / compose `5432`)와 **격리된** Postgres에서 migration만으로 스키마를 올리고, 지갑 Row Lock·Hold 롤백·UNIQUE·Intent 복구·settle 복구를 mock 없이 검증한다.

## 기동

```bash
cd brit-api
cp .env.integration.example .env.integration   # 최초 1회
docker compose -f docker-compose.test.yml up -d
# health: pg_isready -h 127.0.0.1 -p 5433 -U brit_int -d brit_int
npm run test:int
```

마이그레이션은 테스트 스위트 시작 시 `DataSource.runMigrations()`로 적용된다 (`synchronize: false`).

## 금지

- 개발 `DATABASE_NAME=brit` / 포트 `5432` 공유
- `synchronize: true`
- 프로덕션 코드의 `if (test)` 실패 분기 (Int DB Trigger만 사용)

`DATABASE_NAME`에 `_int` 또는 `test`가 없으면 하네스가 즉시 거부한다.

## 범위

| ID | 내용 |
|----|------|
| T1-a | 이중 Connection `reserve` 경합 |
| T1-b | Job INSERT Trigger → Hold TX 전체 롤백 |
| T1-c | UNIQUE 23505 + Service 멱등 |
| T1-d | 한도 부족 reserve 무변경 |
| T1-f | Intent authorize/hold 중복 1회 |
| T1-g | Hold 실패 → Intent `FAILED` |
| T2-a | REDEEM settle 중 `coin_ledger` INSERT Trigger → 예약 유지 · 재시도 COMPLETED |
| T2-b | CHARGE settle 중 동일 Trigger → MS locked 유지 · 재시도 COMPLETED |
| T3 | Webhook URL 변경 시 대기 Delivery 이관·SKIPPED · `webhook_enabled_at` 이후만 백필 |
| T4-a | 워커 3개 동시 실행 → job마다 업체 변경 호출 1회 (SKIP LOCKED) |
| T4-b | Lease 만료 → 다른 워커 재획득(fence+1) · 변경 호출 재전송 없이 STATUS만 · 늦은 워커는 job을 덮어쓰지 못함 |
| T4-c | 지난 fence로 markCompleted/reschedule 거부 |
| T4-d | 같은 거래 변경 호출 동시 2회 → 업체로 1회 |
| T4-e | `STATUS_SYNC` job의 미호출 REDEEM → DEBIT 1회(STATUS·CREDIT 먼저 금지) · 이후 STATUS만 |
| T4-f | job 라벨·거래 종류 불일치 → 호출 없음 · job FAILED · Exchange RECONCILIATION_REQUIRED |

Worker/Cron은 Int 모듈에 등록하지 않는다. Settlement·실 `CoinService`는 TQ-2부터 등록.
T4는 `setup/worker-int.ts`에서 Worker를 직접 만들어 `processBatch()`를 호출한다(스케줄 미등록). 업체 HTTP만 `FakeOperationsClient`로 바꾸고 settle은 no-op이다.
