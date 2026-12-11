# P0 Partner — 관리자 온보딩 (B1)

> **문서 상태:** 구현 SoT (2026-11-05 확정)  
> **범위:** BRIT 운영자가 메신저·메일 접수 후 업체를 등록하고, 업체 담당자(Brit 사용자)를 수동 연결한다.  
> **제외:** 외부 업체 HTTP·Intent Embed·lock 테이블 비동기 복구  
> **포함:** Client 발급, 수수료 Admin, 포털 조회, Sandbox CHARGE/REDEEM 실행  
> **폴더:** `src/modules/partners/` + 앱 `brit-partner`

관련: `brit_erd_v4_mvp_45_tables.md` §6·§7, `brit-front/docs/domains/merchant.md`, `brit-front/docs/roadmap/partner-onboarding-policy.md`

---

## 1. 확정 정책

| ID | 항목 | 확정 |
|----|------|------|
| A | 용어 | DB·API·코드 모두 `partner` (`/v1/admin/partners`) |
| B | 등록 상태 | 관리자 등록 즉시 `ACTIVE` |
| B | 상태 전이 | `ACTIVE ↔ SUSPENDED`, `ACTIVE\|SUSPENDED → TERMINATED` (종료 후 재활성 없음) |
| B | SUSPENDED 담당자 | 신규 `partner_members` 추가 허용 |
| B | TERMINATED 담당자 | **추가 불가**, 기존 담당자 **역할 변경·해제만** |
| C | 담당자 대상 | `users.status = ACTIVE`만 |
| C | 소속 수 | 사용자당 **ACTIVE 소속 업체 1개**. 이미 소속이면 추가 금지 → **변경(재배정)**만 |
| C | 역할 | `OWNER` / `MANAGER` |
| D | 1차 연결 | `partner_members`만. `user_partner_links`는 이번 범위 밖 |
| E | Client | Admin: 전체 발급·회전·폐기·scopes/origins. 포털(OWNER): **Sandbox만** 발급·비밀키 재발급·이름/Origin 수정 |
| F | 관리자 권한 | `ADMIN` · `SYS_ADMIN` 모두 읽기·쓰기 |
| — | 업체 연락처 | 담당자 이름·전화·이메일·텔레그램 (+ memo). 사업자등록번호 없음 |

### 온보딩 흐름

```text
메신저/메일 접수 (시스템 밖)
→ BRIT 관리자: POST /admin/partners (ACTIVE)
→ 업체 담당자: 일반 회원가입 → 승인(ACTIVE)
→ BRIT 관리자: 사용자 검색 후 partner_members 연결
→ 업체 OWNER: brit-partner 「연동」에서 Sandbox Client 발급
→ (이후) SDK · CHARGE · Production Client는 Admin 발급
```

### 업체 포털 (`brit-partner`)

담당자 JWT로 조회:

| Method | Path | 설명 |
|--------|------|------|
| GET | `/v1/partner/me` | 소속 업체·역할 |
| GET | `/v1/partner/dashboard` | 일일/누적 수수료·오늘 전환 요약 |
| GET | `/v1/partner/fee-policies` | 산정 근거(정책) |
| GET | `/v1/partner/fee-accruals` | 수수료 발생 내역 |
| GET | `/v1/partner/exchanges` | CHARGE/REDEEM 내역 |
| GET | `/v1/partner/clients` | 내 업체 연동 키(Client) 목록 — 전 역할 |
| POST | `/v1/partner/clients` | Sandbox Client 발급 — OWNER. SERVER면 비밀키 원문 1회 |
| PATCH | `/v1/partner/clients/:id` | Sandbox 이름·Origin 수정 — OWNER |
| POST | `/v1/partner/clients/:id/rotate-secret` | Sandbox SERVER 비밀키 재발급 — OWNER |

포털 Client 규칙 (`PartnerClientsService.*Portal*`):

- 쓰기는 `OWNER` + 업체 `ACTIVE`만 (`PARTNER_PORTAL_OWNER_REQUIRED`, `PARTNER_PORTAL_NOT_ACTIVE`)
- 환경은 항상 `SANDBOX`. Production 대상 수정·재발급은 `PARTNER_PORTAL_CLIENT_SANDBOX_ONLY`
- scope 허용 목록: `EXCHANGE_CHARGE`, `EXCHANGE_REDEEM`, `STATUS_READ` (`PARTNER_PORTAL_CLIENT_SCOPE_NOT_ALLOWED`)
- 활성 Sandbox Client 업체당 최대 5개 (`PARTNER_PORTAL_CLIENT_LIMIT_EXCEEDED`)
- 폐기(revoke)·webhook·scope 변경은 Admin 전용
- 감사 로그 actor는 담당자 `userId`, reason은 고정 문구

Admin 수수료: `GET|POST /v1/admin/partners/:id/fee-policies`, `POST .../deactivate`. 등록은 정책 한 건씩 사유(`reason` 5~500자, 감사 로그)와 함께 받는다(D-17). 종료 시각 없는 0%·고정 0원 정책은 `PARTNER_FEE_POLICY_ZERO_RATE_REQUIRES_END` — 0%는 기간 한정 프로모션만(D-16). 기간 역전은 `PARTNER_FEE_POLICY_INVALID_PERIOD`.  
Admin 수수료 발생 내역(AD-7 A, 읽기 전용): `GET /v1/admin/partners/:partnerId/fee-accruals` — 포털 `GET /v1/partner/fee-accruals`와 같은 서비스(`PartnerPortalService.listFeeAccruals`)·같은 조건(`exchangeType`, `status`, `from` 이상·`to` 미만 `accruedAt`, `page`/`size`)·같은 응답이다. 최신 `accruedAt`순. 응답의 `statementId`·`statementNumber`는 그 수수료가 지금 묶인 유효 정산서(없으면 `null`). ACCRUED→SETTLED 전이는 정산서 입금 배분으로만 일어난다(§3.1, AD-7 B).  
Admin 준비: `POST .../assets`, `POST .../user-links`, 해제 `POST .../user-links/:linkId/unlink`.  

### 3.1 업체 정산 (AD-7 B)

정산은 거래 건별이 아니라 **기간 집계**다. 수수료 정책은 수수료 산정만 맡고, 주기·기한은 업체 정산 정책이 맡는다.

**정산 정책** `partner_settlement_policies` — 업체마다 이력 행, 지금 정책 1건만 `is_current`(partial unique).

| 필드 | 값 |
|---|---|
| `cycle` | `DAILY`(기본) · `WEEKLY`(`weekday` 1=월~7=일) · `MONTHLY`(`monthDay` 1~28) · `EVERY_N_DAYS`(`intervalDays` 2~90 + `anchorDate`) · `MANUAL`(자동 생성 없음) |
| `cutoffHour` | 0~23, KST 기준 시간. 기간은 `[그날 cutoff, 다음 cutoff)` |
| `paymentDueDays` | 0~60. `originalDueAt = periodEnd + N일`. 기간 끝에서 1시간 넘게 늦게 발행하면 `dueAt = max(originalDueAt, 발행 시각 + max(N,1)일)`(최소 유예 보장), 아니면 `dueAt = originalDueAt` |
| `source` | `DEFAULT`(업체 생성 시 DAILY) · `MIGRATED`(수수료 정책에서 이관) · `ADMIN`(관리자 변경) |
| `requiresReview` · `reviewNote` | 이관 때 CHARGE/REDEEM 정책끼리 정산 값이 달랐던 업체. 가장 최근 정책 값으로 만들고 표시만 한다(대시보드 `SETTLEMENT_POLICY_REVIEW`). 관리자가 정책을 바꾸면 새 행은 `false` |

변경은 사유(5~500자) 필수, 이전 행 `is_current=false` + 새 행. 이미 만든 정산서는 `policy_snapshot`을 들고 있어 영향 없다.

**정산서** `partner_settlement_statements` + 항목 `partner_settlement_statement_items`

- 스케줄러(5분 `@Interval`)는 유효 정산서에 귀속되지 않은 확정 수수료가 있고 지금 정책이 MANUAL이 아닌 업체만 한 번의 쿼리로 골라(`findScheduledTargetPartnerIds`), 그 업체마다 **마지막 유효 정산서 이후 마감된 기간을 오래된 순으로 하나씩** 만든다(누락 정산 복구, 업체당 한 번에 최대 31기간). 수수료가 없는 기간·무효로 만든 기간은 건너뛰고, 한 기간이 실패하면 그 업체는 거기서 멈췄다가 다음 실행에서 같은 기간부터 다시 한다. 스케줄러가 멈췄던 기간의 수수료는 이월이 아니라 제 기간 정산서로 들어간다. 관리자는 `periodEnd`를 주고 수동으로 만들 수 있다.
- **최초 정산**(`generationType = INITIAL`): 유효 정산서가 아직 없는 업체는, 정산 적용 시각(업체의 첫 정산 정책 `created_at` — 기존 업체는 이관 시각, 새 업체는 생성 시각) 직전 기간 경계까지의 미정산 수수료를 한 장으로 따로 묶는다. 기간 시작은 가장 오래된 수수료, 전부 당기다. 그 뒤부터 정기 정산이다. 경계 이전 수수료가 없으면 최초 정산 시도(잠금 트랜잭션) 자체를 건너뛴다.
- 이미 만든 정산서는 스케줄러가 다시 계산·수정하지 않는다.
- 대상: `accrued_at < periodEnd`, `status = ACCRUED`, 유효 항목이 없는 수수료. CHARGE·REDEEM을 한 정산서에 합친다. `periodStart` 이상은 **당기**, 그 전(무효로 풀린 항목, 기간 마감 뒤 늦게 기록된 수수료)은 **이월**(`isCarriedOver`). 금액·건수를 `current*`·`carried*`로 나눠 저장한다. 0건이면 만들지 않는다.
- 기존 정산서의 미납 잔액은 이월하지 않는다. 그 정산서에 남는다.
- 기간: 스케줄은 `max(정책 기간 시작, 마지막 유효 정산서 periodEnd)`, 수동은 마지막 유효 정산서 `periodEnd`(없으면 가장 이른 대상 `accruedAt`).
- 중복 방지: 업체 advisory lock + 수수료 행 `FOR UPDATE` + partial unique `(partner_id, period_start, period_end) WHERE status<>'VOID'`, `(accrual_id) WHERE released_at IS NULL`.
- 상태: `ISSUED` → `PARTIALLY_PAID` → `PAID`(유효 배분 합 = 합계). 배분이 바뀔 때마다 다시 계산한다. `PAID`가 되면 항목 수수료를 `SETTLED`(`settled_at`), `PAID`에서 풀리면 `ACCRUED`로 되돌린다. 합계가 0원(0% 프로모션·원 미만 버림 수수료만)이면 입금 없이 처음부터 `PAID`로 만든다. 응답의 `outstandingAmount = total − paid`, `isOverdue = dueAt < now && status ∉ {PAID, VOID}`.
- 무효(`VOID`, **SYS_ADMIN**): `reasonCode`(`DUPLICATE` · `WRONG_PERIOD` · `WRONG_AMOUNT` · `OTHER`) + 사유. 유효 배분이 있으면 `PARTNER_SETTLEMENT_STATEMENT_HAS_ALLOCATIONS` — 배분을 먼저 취소한다. 행은 지우지 않고, 항목은 `released_at`으로 풀려 다음 기간 정산서에 이월된다. 스케줄러는 무효 정산서가 있는 기간(같은 `periodEnd`)을 다시 만들지 않는다 — 같은 기간으로 다시 묶으려면 관리자가 그 `periodEnd`로 수동 생성한다.

**입금** `partner_settlement_deposits` (+ `_files`, `_allocations`, `_refunds`)

- BRIT 법인 계좌·지갑으로 들어온 실제 입금을 관리자가 확인한 뒤 등록한다. 정산서와 별도 엔티티이고, 배분(allocation)으로 연결한다. `Idempotency-Key` 헤더 필수. 같은 키 + 같은 내용 재요청은 같은 입금을 돌려주고, 내용이 다르거나(정규화한 수단별 필드·`depositedAt`·`memo`·`allocations`의 sha256 `request_hash`) 다른 업체면 409 `IDEMPOTENCY_KEY_CONFLICT`(Coin 조정 API와 같은 규칙). 증빙 파일은 별도 API라 비교하지 않는다. 같은 송금을 다른 키로 등록하는 건 TXID 중복 검증(`PARTNER_SETTLEMENT_DEPOSIT_DUPLICATE_TRANSFER`)이 따로 막는다.
- `USDT`: `network`(`TRON_TRC20` · `ETHEREUM_ERC20` · `BSC_BEP20` · `POLYGON`), `txHash`, `eventIndex`(기본 0), `assetAmount`(소수 6자리), `fromAddress`, `toAddress`, `exchangeRate`, `depositedAt`. `krwAmount = FLOOR(assetAmount × exchangeRate)`를 서버가 계산한다(보낸 값이 다르면 거부). 세 값을 따로 보존한다. `txHash`는 소문자·`0x` 없는 형태로 저장한다(EVM 표기 `0x…`와 같은 거래). 같은 `(network, txHash, eventIndex)`는 취소되지 않은 입금에 한 번만 — `PARTNER_SETTLEMENT_DEPOSIT_DUPLICATE_TRANSFER`. unique 인덱스는 정규화된 `tx_hash` 컬럼에 그대로 걸고, `1753750000000`이 기존 행을 같은 형태로 정규화했다.
- `BANK_TRANSFER`: `depositorName`, `krwAmount`, `depositedAt`, 선택 `bankTransactionId`(공백을 빼고 대문자로 정규화해 저장 · 취소되지 않은 입금 전체에서 중복 금지 — 같은 법인 계좌 거래를 다른 업체 입금으로 다시 등록할 수 없다, `PARTNER_SETTLEMENT_DEPOSIT_DUPLICATE_TRANSFER`).
- MVP는 수동 확인(`source = MANUAL`): 관리자가 탐색기·은행 내역에서 성공 여부, 토큰, 수신 주소, 금액을 확인한다. `BANK_API`·`CHAIN_API`, `externalReference`는 연동용 자리만 있다.
- 증빙: jpeg/png/webp/pdf, 파일당 10MB, 요청당 5개, 입금당 20개. 은행 내역이 담길 수 있어 **비공개** — `<자산 루트>/private/settlements/<depositId>/`(`/assets` 정적 서빙 밖)에 쓰고 `storage_key`(자산 루트 기준 상대 경로)로 남긴다. 응답의 `url`은 관리자 다운로드 API 경로(`/admin/partners/…/files/:fileId`, `Cache-Control: private, no-store`, `X-Content-Type-Options: nosniff`, RFC 5987 `filename*`)다. 열람할 때마다 `VIEW_PARTNER_SETTLEMENT_EVIDENCE` 감사 로그를 남긴다. 저장 파일이 없으면 404, 그 밖의 디스크 오류는 500으로 드러낸다. 첨부는 입금 행을 잠근 채 개수 확인 → 파일 쓰기 → 행 저장을 한 트랜잭션으로 해서 동시에 올려도 상한을 넘지 않고, 실패하면 이미 쓴 파일을 지운다. 비공개 전환(`1753740000000`) 전에 올린 파일은 `assets/settlements/`에 남아 있어 그 경로로도 열린다 — 필요하면 옮긴 뒤 `storage_key`를 고친다.
- 번호(`PS-`·`PD-` + KST 날짜 + 랜덤 6자리)가 겹치면 트랜잭션을 통째로 최대 3번 다시 돌린다.
- 배분: 입금 잔액(`krw − allocated − refunded`)과 정산서 잔액을 넘지 못한다. 한 입금을 여러 정산서에(일괄), 여러 입금을 한 정산서에(부분) 배분할 수 있다. 초과 입금은 자동 배분하지 않고 미배분(`unallocatedKrwAmount`)으로 남는다. 잠금 순서: 입금 → 정산서(id순).
- **SYS_ADMIN**: 배분 취소(정산 완료 취소), 입금 확인 취소(시스템 기록만, 그 입금의 유효 배분을 연쇄 취소), 반환 기록(실제 자금 반환, 미배분 잔액 안에서만 — 건별로 `partner_settlement_refunds`에 금액·반환 시각·송금 식별값·사유를 남기고, 입금의 `refunded_krw_amount`는 합계 캐시. 입금 상세 응답 `refunds[]`). 모두 사유 필수, 행은 지우지 않는다.

**이력**: `partner_settlement_events`(정책·정산서·입금·배분의 action, from/to 상태, before/after, 사유, actor, ip)와 관리자 작업은 `audit_logs`(`*_PARTNER_SETTLEMENT_*`)에 같이 남긴다.

**스키마 동기화**: 앱은 `synchronize: false` + 기동 시 마이그레이션 적용(`migrationsRun`)이다(`docs/p0/README.md`). 그 전에 켜져 있던 synchronize가 엔티티에 없는 인덱스·CHECK·FK를 지웠기 때문에, 정산 엔티티 8개는 마이그레이션의 CHECK(`@Check`)·부분 unique 인덱스(`@Index … where`)·FK(`@ManyToOne` + `foreignKeyConstraintName`, 조회에는 쓰지 않음)·기본값을 **같은 이름으로** 선언한다. 마이그레이션을 다 돌린 DB에서 synchronize가 정산 테이블에 내는 SQL은 0건이어야 한다 — 제약을 추가·변경할 때 마이그레이션과 엔티티를 같이 고친다.

| 메서드 | 경로 (`/v1/admin/partners/:partnerId/…`) | 권한 |
|---|---|---|
| GET · PUT | `settlement-policy` | ADMIN |
| GET | `settlement-policy/history` | ADMIN |
| GET · POST | `settlement-statements` (POST `{ periodEnd }`) | ADMIN |
| GET | `settlement-statements/:statementId` (항목·배분·이력) | ADMIN |
| POST | `settlement-statements/:statementId/void` | SYS_ADMIN |
| GET · POST | `settlement-deposits` (POST: `Idempotency-Key`, 선택 `allocations[]`) | ADMIN |
| GET | `settlement-deposits/:depositId` | ADMIN |
| POST | `settlement-deposits/:depositId/allocations` · `/files`(multipart `files`) | ADMIN |
| GET | `settlement-deposits/:depositId/files/:fileId` (증빙 내려받기, 비공개) | ADMIN |
| POST | `settlement-deposits/:depositId/cancel` · `/refunds` | SYS_ADMIN |
| POST | `settlement-allocations/:allocationId/cancel` | SYS_ADMIN |

**수수료 정책 정산 필드 제거**: `settlement_cycle`·`settlement_weekday`·`payment_due_days`는 `1753710000000-AddPartnerSettlements`가 값을 업체 정산 정책으로 옮긴 뒤 `1753720000000-DropFeePolicySettlementColumns`에서 지웠다(down은 지금 정산 정책 값으로 되살림). 수수료 정책 API 요청·응답에도 없다. 포털 업체 정산 화면은 후속이다.
사용자 연결은 POL-LINK-001(업체별 1:1, 해제 이력 보존): 같은 업체 다른 키 → `PARTNER_USER_ALREADY_LINKED`, 타 사용자 키 → `PARTNER_USER_LINK_ALREADY_EXISTS`. 정책 SoT `brit-front/docs/domains/merchant.md` §5.1.  
CHARGE/REDEEM: `POST /v1/partner/exchanges/charge|redeem` (Client Secret + scope, 업체 ACTIVE).  
멱등: `(partner_id, idempotency_key)` unique (업체 스코프). Sandbox 동기 경로는 중간 상태 row를 여러 번 저장하지 않고 COMPLETED로 확정.  
포털: SUSPENDED 조회 허용 / TERMINATED 차단. 수수료 표시는 전환과 동일 선택 규칙(exact→ALL).  
스키마: links/assets/exchanges/fees + `partner_coin_wallets` / `partner_coin_ledger_entries`.

**연동 샘플:** `brit-sample-shop/` — 가짜 업체(웹+서버)가 동기 CHARGE를 호출한다.  
Secret은 샘플 **서버**에만 둔다. SDK·Embed·사용자 PIN은 2단계(`merchant.md` §18.1).

---

## 2. 테이블 (1차 마이그레이션)

### partners

| 컬럼 | 타입 | 비고 |
|------|------|------|
| id | UUID PK | |
| code | VARCHAR(30) UNIQUE | 내부 코드 |
| name | VARCHAR(100) | |
| status | partner_status | ACTIVE / SUSPENDED / TERMINATED |
| contact_name | VARCHAR(50) | |
| contact_phone | VARCHAR(30) | |
| contact_email | VARCHAR(100) | |
| contact_telegram | VARCHAR(100) NULL | |
| memo | TEXT NULL | 접수 채널·메모 |
| created_at / updated_at | TIMESTAMPTZ | |

사업자등록번호·is_public 등 미사용 컬럼은 넣지 않는다.

### partner_members

| 컬럼 | 타입 |
|------|------|
| id | UUID PK |
| partner_id | UUID FK |
| user_id | UUID FK |
| role | partner_member_role (OWNER / MANAGER) |
| status | partner_member_status (ACTIVE / REMOVED) |
| invited_by_user_id | UUID FK NULL |
| joined_at | TIMESTAMPTZ NULL |
| removed_at | TIMESTAMPTZ NULL |
| created_at / updated_at | TIMESTAMPTZ |

인덱스:

- UNIQUE partial: `(user_id) WHERE status = 'ACTIVE'` — 사용자당 활성 소속 1개
- UNIQUE partial: `(partner_id, user_id) WHERE status = 'ACTIVE'`
- INDEX `(partner_id, status)`

### Client

- `partner_clients` — `client_id` UNIQUE, `environment`, `client_type`, `name`, `webhook_url`, `status`
- `partner_client_secrets` — `secret_hash`만 저장
- `partner_client_scopes` — PK `(partner_client_id, scope_code)`
- `partner_client_origins` — PK `(partner_client_id, origin)`

enum 값:

| Enum | Values |
|------|--------|
| partner_client_environment | SANDBOX, PRODUCTION |
| partner_client_type | SERVER, PUBLIC_SDK |
| partner_client_status | ACTIVE, SUSPENDED, REVOKED |
| partner_client_secret_type | API_SECRET, WEBHOOK_SECRET |
| partner_client_secret_status | ACTIVE, REVOKED |
| partner_client_scope_code | USER_LINK, BALANCE_READ, EXCHANGE_CHARGE, EXCHANGE_REDEEM, STATUS_READ |

---

## 3. Admin API

권한: `JwtAuthGuard` + `RolesGuard(ADMIN|SYS_ADMIN)` + `ActiveAdminGuard`

```text
GET    /v1/admin/partners
POST   /v1/admin/partners
GET    /v1/admin/partners/:partnerId
PATCH  /v1/admin/partners/:partnerId
POST   /v1/admin/partners/:partnerId/suspend
POST   /v1/admin/partners/:partnerId/resume
POST   /v1/admin/partners/:partnerId/terminate

GET    /v1/admin/partners/:partnerId/members
POST   /v1/admin/partners/:partnerId/members              # 신규 연결 (타 업체 ACTIVE 소속 없으면)
POST   /v1/admin/partners/:partnerId/members/reassign     # 타 업체 소속 → 이 업체로 변경
PATCH  /v1/admin/partners/:partnerId/members/:memberId    # role
POST   /v1/admin/partners/:partnerId/members/:memberId/remove

GET    /v1/admin/partners/:partnerId/clients
POST   /v1/admin/partners/:partnerId/clients
GET    /v1/admin/partners/:partnerId/clients/:partnerClientId
PATCH  /v1/admin/partners/:partnerId/clients/:partnerClientId
POST   /v1/admin/partners/:partnerId/clients/:partnerClientId/rotate-secret
POST   /v1/admin/partners/:partnerId/clients/:partnerClientId/revoke
```

### 요청 필드

**Create partner**

- `code`, `name` (필수)
- `contactName`, `contactPhone`, `contactEmail` (필수)
- `contactTelegram`, `memo` (선택)
- `reason` (감사, 필수)

**Update partner** — code 변경 불가. 연락처·name·memo + `reason`

**Member assign** — `userId`, `role`, `reason`  
**Reassign** — `userId`, `role`, `reason` (기존 ACTIVE 멤버십 종료 후 이 업체에 생성)  
**Remove** — `reason`

### 업무 규칙

1. 담당자 연결 대상 `users.status`는 `ACTIVE`만.
2. TERMINATED 업체: assign/reassign 거부. role 변경·remove만.
3. 이미 다른 업체 ACTIVE 멤버인 사용자에게 assign → `PARTNER_MEMBER_ALREADY_ASSIGNED` (reassign 사용).
4. 동일 업체에 이미 ACTIVE면 Conflict.
5. 상태 전이 위반 → `PARTNER_INVALID_STATUS_TRANSITION`.

### 감사 로그

| action_type | target_type |
|-------------|-------------|
| CREATE_PARTNER | PARTNER |
| UPDATE_PARTNER | PARTNER |
| SUSPEND_PARTNER | PARTNER |
| RESUME_PARTNER | PARTNER |
| TERMINATE_PARTNER | PARTNER |
| ASSIGN_PARTNER_MEMBER | PARTNER_MEMBER |
| REASSIGN_PARTNER_MEMBER | PARTNER_MEMBER |
| CHANGE_PARTNER_MEMBER_ROLE | PARTNER_MEMBER |
| REMOVE_PARTNER_MEMBER | PARTNER_MEMBER |
| CREATE_PARTNER_CLIENT | PARTNER_CLIENT |
| UPDATE_PARTNER_CLIENT | PARTNER_CLIENT |
| ROTATE_PARTNER_CLIENT_SECRET | PARTNER_CLIENT |
| REVOKE_PARTNER_CLIENT | PARTNER_CLIENT |

### Client 규칙

1. TERMINATED 업체: Client 신규 발급 불가.
2. `clientId`(공개) ≠ DB PK `id`. SDK에는 `clientId`만.
3. SERVER: 발급·회전 시 `apiSecretPlaintext` 한 번만 반환. DB는 `secret_hash`(bcrypt).
4. PUBLIC_SDK: Origin 1개 이상 필수. API Secret 없음.
5. Scope 1개 이상 필수.

### Client 수정과 도메인 이전 (2026-12-09)

업체가 도메인을 옮길 때 운영자는 어드민 Client 탭 [수정]에서 허용 Origin·Webhook URL·Operations URL을 바꾼다. 바뀐 필드만 보낸다.

| 바뀐 값 | 서버 동작 |
|---|---|
| `origins` | 새 Intent·연결 세션부터 적용. 이미 만든 Intent·세션은 생성 때 받은 `returnOrigin`으로 postMessage를 보낸다. 이전 중에는 옛·새 Origin을 함께 둔다 |
| `webhookUrl` → 새 URL | 같은 TX에서 이 Client의 `PENDING`·`CLAIMED` Delivery `destination_url`을 새 URL로 바꾼다. `DELIVERED`·`FAILED` 기록은 그대로 둔다 |
| `webhookUrl` → null | 대기(`PENDING`·`CLAIMED`) Delivery를 `SKIPPED`(`last_error = WEBHOOK_URL_REMOVED`)로 멈춘다 |
| `operationsBaseUrl` | 다음 Operations 호출부터 새 주소. 진행 중 Exchange도 같다 |

`PATCH /v1/admin/partners/:partnerId/clients/:partnerClientId` 응답은 Client 현재 상태 + (발급 시) 키 원문 + `changeSummary`다.

```json
{
  "clientId": "shop_prod_ab12cd34",
  "webhookUrl": "https://new-shop.example/hooks",
  "apiSecretPlaintext": null,
  "operationsSigningSecretPlaintext": null,
  "webhookSecretPlaintext": null,
  "changeSummary": {
    "changedFields": ["webhookUrl", "origins"],
    "webhookDeliveriesRedirected": 3,
    "webhookDeliveriesSkipped": 0,
    "issuedSecrets": [],
    "notices": [
      "허용 Origin을 바꿨어요. 새 충전·환전·연결 요청부터 적용되고, 이미 열린 팝업은 만들 때 받은 returnOrigin으로 결과를 보내요.",
      "대기 중이던 Webhook 3건을 새 주소로 보내요."
    ]
  }
}
```

`POST /v1/admin/partners/:partnerId/webhook-deliveries/:deliveryId/retry`는 Client의 **현재** `webhookUrl`로 목적지를 다시 잡는다. URL이 없으면 `PARTNER_WEBHOOK_URL_NOT_CONFIGURED`(400).

```json
{
  "id": "…",
  "status": "PENDING",
  "destinationUrl": "https://new-shop.example/hooks",
  "previousDestinationUrl": "https://old-shop.example/hooks",
  "remainingAttempts": 1,
  "message": "Webhook 주소가 바뀌어서 새 주소로 다시 보내요. (최대 1회 시도)"
}
```

### 전환 전 점검 (2026-12-10)

`GET /v1/admin/partners/:partnerId/clients/:partnerClientId/in-flight` — 읽기 전용 스냅샷. 이 Client로 끝나지 않은 머니 흐름 수를 센다.

| 필드 | 세는 것 |
|---|---|
| `inFlightExchangeCount` | Exchange `REQUESTED`·`ASSET_LOCKED`·`PARTNER_PROCESSING` |
| `reconciliationRequiredCount` | Exchange `RECONCILIATION_REQUIRED` |
| `processingPaymentIntentCount` | Intent `USER_AUTHORIZED`·`PAYMENT_PROCESSING` |
| `pendingWebhookDeliveryCount` / `failedWebhookDeliveryCount` | Delivery `PENDING`·`CLAIMED` / `FAILED` |

`readyToSwitchOperations` = 위 세 Exchange·Intent 수가 모두 0. Webhook 수는 안내(`notices`)만 하고 판단에 넣지 않는다 (URL을 바꾸면 대기 Delivery가 새 주소로 옮겨 가므로). 서버는 저장을 막지 않는다 — 어드민 수정 drawer가 미리보기와 확인 창(위험 표시)으로 경고한다. 운영 절차: [`brit-admin/docs/runbook-partner-endpoint-migration.md`](../../../brit-admin/docs/runbook-partner-endpoint-migration.md).

### Webhook 백필 시작점 (`webhook_enabled_at`, 2026-12-10)

`partner_clients.webhook_enabled_at`(nullable)은 Webhook URL을 켠 시각이다. 생성 때 URL이 있으면 now, 수정에서 null→URL이면 now, URL→null이면 null, URL→URL이면 유지한다. 마이그레이션은 기존 URL 보유 Client를 `created_at`으로 채운다.

Delivery 워커의 이벤트 백필은 `e.created_at >= c.webhook_enabled_at`인 이벤트만 Delivery로 만든다. 나중에 URL을 등록해도 과거 이벤트가 한꺼번에 나가지 않는다. 과거 건이 필요하면 업체가 거래 조회 API로 맞춘다.

### 키 회전 유예 (2026-12-10)

API Secret·Webhook Secret·Operations 서명 키를 회전해도 이전 키를 바로 `REVOKED`로 바꾸지 않는다. 이전 ACTIVE 키에 `expires_at = now + 24h`(`PARTNER_SECRET_ROTATION_GRACE_MS`)를 건다.

- 이미 유예 중인 키는 더 늦추지 않는다. 유예가 지난 키는 다음 회전 때 `REVOKED`로 정리한다.
- "쓸 수 있는 키" = `status = ACTIVE` 그리고 (`expires_at IS NULL` 또는 `expires_at > now`). Partner API 인증 가드와 서명 키 로더(`utils/partner-signing-keys.util.ts`)가 같은 규칙을 쓴다.
- Webhook·Operations 요청은 가장 최근 키로 `X-Brit-Signature`·`X-Brit-Key-Id`를 만든다. 유예 중인 직전 키가 있으면 `X-Brit-Signature-Previous`·`X-Brit-Key-Id-Previous`를 함께 보낸다. 업체 검증기는 둘 중 하나만 맞으면 통과시킨다.
- Client 폐기(`revoke`)는 유예 없이 모든 키를 즉시 `REVOKED`로 바꾼다.
- 발급·회전 응답의 `previousKeyExpiresAt`(ISO)은 이전 키가 끝나는 시각이다. 이전 키가 없으면 null이다.

### Webhook 전송 규칙과 테스트 전송 (2026-12-10)

- 리다이렉트(3xx)는 따라가지 않는다. `lastError = WEBHOOK_REDIRECT_NOT_ALLOWED:HTTP_301->{Location}`으로 재시도 대상이 된다.
- 보내기 직전에 `assertSafeWebhookUrl`로 URL을 다시 검사한다. 통과하지 못하면 Delivery를 `SKIPPED`(`WEBHOOK_URL_UNSAFE:…`)로 멈춘다. 운영자가 URL을 고친 뒤 재전송한다.
- 테스트 전송: `POST /v1/admin/partners/:partnerId/clients/:partnerClientId/webhook-test` · `POST /v1/partner/clients/:partnerClientId/webhook-test`(포털 OWNER). 현재 Webhook URL로 `{ eventId, event: "WEBHOOK_TEST", test: true, clientId, sentAt }`를 실제와 같은 서명으로 한 번 보낸다. Delivery·원장은 바뀌지 않는다.

```json
{
  "ok": false,
  "eventId": "…",
  "destinationUrl": "https://shop.example/hooks",
  "httpStatus": 301,
  "durationMs": 84,
  "keyId": "…",
  "sentPreviousSignature": false,
  "errorCode": "WEBHOOK_REDIRECT_NOT_ALLOWED",
  "responseSnippet": null,
  "message": "업체 서버가 https://www.shop.example/hooks로 리다이렉트했어요(301). 리다이렉트는 따라가지 않으니 알림 URL을 최종 주소로 바꿔 주세요."
}
```

### 운영 환경변수 부팅 검사

`NODE_ENV=production`이면 `ConfigModule` `validate`(`common/utils/deployment-env.util.ts`)가 아래를 검사하고, 어기면 서버가 뜨지 않는다. 개발 환경은 localhost 기본값을 그대로 쓴다.

- `CORS_ORIGINS` 필수. origin만(경로·끝 슬래시 금지), 로컬 주소 금지
- `BRIT_EMBED_BASE_URL` 필수. https, 로컬 주소 금지
- `BRIT_EMBED_BASE_URL`의 origin이 `CORS_ORIGINS`에 있어야 한다 (Embed 팝업의 API 호출이 CORS로 막히지 않게)

---

## 4. 관리자 화면 필드

| 화면 | 필드 |
|------|------|
| 목록 | code, name, status, contactName, contactPhone, updatedAt |
| 등록/수정 | code(등록만), name, contactName, contactPhone, contactEmail, contactTelegram, memo, reason |
| 상세 | 위 + 상태 액션(중지/재개/종료) |
| 담당자 탭 | loginId, nickname/실명, role, status, joinedAt · 연결/재배정/역할변경/해제 |
| Client 탭 | clientId, environment, clientType, status, scopes · 발급/수정(Origin·Webhook·처리 방식·Operations URL·서명 키 재발급)/Secret회전/폐기 |

검색: 업체 code·name·담당자 연락처. 담당자 연결 시 사용자 loginId·전화 검색(기존 users 검색 패턴 재사용).

---

## 5. 예외 code

| code | 의미 |
|------|------|
| PARTNER_NOT_FOUND | 업체 없음 |
| PARTNER_CODE_DUPLICATE | code 중복 |
| PARTNER_INVALID_STATUS_TRANSITION | 상태 전이 불가 |
| PARTNER_TERMINATED | 종료 업체에 추가 연결 불가 |
| PARTNER_MEMBER_NOT_FOUND | 멤버 없음 |
| PARTNER_MEMBER_USER_NOT_ACTIVE | 사용자 ACTIVE 아님 |
| PARTNER_MEMBER_ALREADY_ASSIGNED | 타 업체 소속 → reassign 필요 |
| PARTNER_MEMBER_ALREADY_ON_PARTNER | 이미 이 업체 소속 |
| PARTNER_MEMBER_NOT_ASSIGNED | reassign 대상 소속 없음 |
| PARTNER_CLIENT_NOT_FOUND | Client 없음 |
| PARTNER_CLIENT_REVOKED | 이미 폐기 |
| PARTNER_CLIENT_NOT_ACTIVE | ACTIVE만 Secret 회전 |
| PARTNER_CLIENT_SECRET_NOT_APPLICABLE | SERVER만 Secret |
| PARTNER_CLIENT_SCOPES_REQUIRED | Scope 필요 |
| PARTNER_CLIENT_ORIGINS_REQUIRED | PUBLIC_SDK Origin 필요 |
| PARTNER_WEBHOOK_URL_NOT_CONFIGURED | Webhook URL 없는 Client의 Delivery 재전송·테스트 전송 |
| PARTNER_WEBHOOK_SECRET_MISSING | 쓸 수 있는 Webhook 서명 키 없음 (테스트 전송) |
| PARTNER_SETTLEMENT_POLICY_INVALID | 정산 정책 값이 주기와 맞지 않음 (400) |
| PARTNER_SETTLEMENT_POLICY_NOT_FOUND | 정산 정책 없음 (404) |
| PARTNER_SETTLEMENT_PERIOD_INVALID | 수동 생성 `periodEnd`가 마지막 정산서 이전·미래 (400) |
| PARTNER_SETTLEMENT_NOTHING_TO_BILL | 수동 생성 대상 수수료 없음 (400) |
| PARTNER_SETTLEMENT_STATEMENT_NOT_FOUND | 정산서 없음 (404) |
| PARTNER_SETTLEMENT_STATEMENT_VOIDED | 무효 정산서에 배분·재무효 (409) |
| PARTNER_SETTLEMENT_STATEMENT_HAS_ALLOCATIONS | 유효 배분이 남은 정산서 무효 (409) |
| PARTNER_SETTLEMENT_DEPOSIT_NOT_FOUND | 입금 없음 (404) |
| PARTNER_SETTLEMENT_DEPOSIT_CANCELED | 취소된 입금에 작업 (409) |
| PARTNER_SETTLEMENT_DEPOSIT_INVALID | 수단별 필드 누락·환산 불일치·미래 시각 (400) |
| PARTNER_SETTLEMENT_DEPOSIT_DUPLICATE_TRANSFER | 같은 체인 이벤트·은행 거래 재등록 (409) |
| PARTNER_SETTLEMENT_IDEMPOTENCY_KEY_REQUIRED | `Idempotency-Key` 없음 (400) |
| IDEMPOTENCY_KEY_CONFLICT | 같은 `Idempotency-Key`로 다른 내용의 입금 요청, 또는 다른 업체에 사용 (409) |
| PARTNER_SETTLEMENT_ALLOCATION_EXCEEDS_DEPOSIT | 배분 합이 입금 잔액 초과 (400) |
| PARTNER_SETTLEMENT_ALLOCATION_EXCEEDS_STATEMENT | 배분이 정산서 잔액 초과 (400) |
| PARTNER_SETTLEMENT_ALLOCATION_NOT_FOUND | 배분 없음 (404) |
| PARTNER_SETTLEMENT_ALLOCATION_CANCELED | 이미 취소된 배분 (409) |
| PARTNER_SETTLEMENT_REFUND_EXCEEDS_UNALLOCATED | 반환이 미배분 잔액 초과 (400) |
| PARTNER_SETTLEMENT_EVIDENCE_INVALID | 증빙 형식·크기·개수 위반 (400) |
| PARTNER_SETTLEMENT_EVIDENCE_NOT_FOUND | 증빙 파일 없음·다른 업체 경로·저장 파일 유실 (404) |

---

## 6. Production CHARGE/REDEEM 게이트 (TQ-0 · Gate3 정책)

제품 SoT: [merchant.md §8.9](../../../brit-front/docs/domains/merchant.md).  
코드: `utils/partner-production-exchange-gate.util.ts` · Intent Gate1/2 · Ops Gate3 · Worker `PAUSED`.

| env | 의미 | truthy |
|-----|------|--------|
| `PARTNER_PRODUCTION_CHARGE_ENABLED` | Production **신규** CHARGE Intent/PIN | `1` · `true` · `yes` |
| `PARTNER_PRODUCTION_REDEEM_ENABLED` | Production **신규** REDEEM Intent/PIN | 동일 |
| `PARTNER_OUTBOUND_MUTATION_PAUSED` | 외부 CREDIT/DEBIT **긴급 중단** | 동일 |

Sandbox는 출시 플래그만 우회. Hold 완료 건은 출시 OFF여도 Gate3가 CREDIT/DEBIT 실행.  
긴급중단 시 Job `PAUSED`(STATUS 루프 없음) · 해제 시 PENDING 복귀.  
개방 전 품질: merchant.md §18.2 TQ-1…3.

---

## 7. 구현 체크

- [x] 정책·API 문서
- [x] Migration + Entity (`1753380000000-AddPartnerAdminOnboarding`)
- [x] PartnersService + AdminPartnersController
- [x] Audit enum
- [x] brit-admin `features/partners`
- [x] Client 발급 API·Admin UI
- [x] 업체 포털 (`brit-partner`) 조회·Sandbox CHARGE/REDEEM
- [x] idempotency partner-scope + Partners/Members 단위 테스트
- [x] Production 게이트 util (§8.9 · TQ-0 · Gate3 출시/긴급중단 분리)
- [x] 업체 정산 정책·정산서·입금 (AD-7 B, `1753710000000-AddPartnerSettlements`)
- [x] 수수료 정책 정산 컬럼 제거 (`1753720000000-DropFeePolicySettlementColumns`)
- [ ] 포털 정산 화면·체인/은행 API 연동 (후속)
