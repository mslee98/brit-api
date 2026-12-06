# PostgreSQL Integration (TQ-1 · TQ-2)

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

Worker/Cron은 Int 모듈에 등록하지 않는다. Settlement·실 `CoinService`는 TQ-2부터 등록.
