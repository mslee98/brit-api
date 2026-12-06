---
paths:
  - "src/**/*.entity.ts"
  - "src/**/entities/**/*.ts"
  - "src/database/migrations/**/*.ts"
---

<!-- Cursor `brit-api/.cursor/rules/nestjs-entity.mdc`에서 이전(2026-12-06, 원본은 git 이력). 이 파일이 기준이다. -->

# NestJS Entity Rules

## 동일 의미 = 동일 이름·타입

`useYn`/`isUse`/`enabled`/`active` 혼용 금지. 신규는 boolean:

```ts
@Column({ name: "is_active", type: "boolean", default: true })
isActive: boolean;
```

Boolean 접두사: `is`(상태), `has`(보유), `can`(가능), `requires`(필요).

업무 상태가 2개 이상이면 Boolean 여러 개 대신 **Enum** (`PENDING`/`ACTIVE`/`SUSPENDED` 등 대문자 영문).

## 공통 컬럼

```ts
@PrimaryGeneratedColumn("uuid") id: string;
@CreateDateColumn({ name: "created_at", type: "timestamptz" }) createdAt: Date;
@UpdateDateColumn({ name: "updated_at", type: "timestamptz" }) updatedAt: Date;
```

Soft Delete(`deletedAt`)는 복구·감사 필요가 있을 때만. 습관적 적용 금지.

`BaseEntity`는 id/createdAt/updatedAt만. 도메인 상태·생성자·비즈니스 메서드 넣지 않음.

## 네이밍·타입

| 영역 | 규칙 |
|------|------|
| TS | camelCase |
| DB | snake_case (`name` 옵션 명시) |
| FK | `{entity}Id` / `{entity}_id` |
| 문자열 | `varchar` 길이 필수, DTO MaxLength와 일치 |
| Nullable | `string \| null` (optional `?` 금지). undefined=미전달, null=DB 없음 |
| 날짜/시각 | `timestamptz` + `Date`. DATE/TIME은 문자열(`YYYY-MM-DD` / `HH:mm:ss`) 권장 |
| 금액 | float/double 금지. 원 단위 `bigint`(string), 소수 `decimal`(string) |

## 보안

비밀번호·PIN·계좌번호·복구토큰 평문 저장 금지. `passwordHash`/`pinHash` 등 해시·암호문.
주민등록번호는 ERD v3 정책상 `user_profiles.resident_registration_number`에 **평문** 저장한다(의도적). 단 API 응답·로그·감사 로그에 전체 주민번호 노출 금지.
Entity를 API 응답으로 직접 반환하지 않음. 응답 DTO에 hash/토큰/전체 계좌/전체 주민번호 포함 금지.

## ERD v3 사용자 스키마 (승인됨)

로그인 계정과 프로필·역할·계좌·지갑을 분리한다. 가입은 외부 본인인증 없이 제출 후 관리자 승인.

```text
users                     → 로그인·가입 상태 (PENDING→ACTIVE, 승인/반려 필드)
user_profiles             → 실명·주민번호 평문·통신사·거래 PIN (users 1:1)
user_roles                → USER/ADMIN/SYS_ADMIN 부여·회수 이력 (UUID PK)
user_consents             → 동의 종류·문서버전별 이력
user_sessions             → Refresh Token·기기 (auth 모듈, session_status)
banks                     → 은행 마스터
user_bank_accounts        → 계좌 이력 (PENDING_APPROVAL 등)
user_approval_reviews     → 가입 심사 불변 이력
user_bank_account_reviews → 계좌 조치 이력
user_coin_wallets         → 사용자 Coin 잔액 집계 (users 1:1, CoinsModule)
user_coin_lots            → Coin 출처·잔량 (CoinsModule)
coin_ledger_entries       → 사용자 Coin 불변 원장 (CoinsModule)
coin_purchases            → Brit Coin 구매 (CoinsModule)
audit_logs                → 관리자 민감 운영 로그 (AdminsModule)
notification_events       → 알림 대상 업무 사건 (가입 요청 등)
notification_recipients   → 수신자별 읽음·보관
```

추가 분리는 1:N·별도 생명주기·접근권한 상이·대용량·조회패턴 완전 상이·법적 격리일 때만.

필수 인덱스 예: `login_id`, `phone_e164`, `nickname`, `resident_registration_number` unique.

## 컬럼 추가 전

프로젝트 전체에서 같은 의미 필드(`isActive`, `useYn`, `status` 등) 검색. 이미 있으면 기존 이름·타입 따름. 불일치 시 새 형식 추가하지 말고 통일 방향 제안.
