# brit-api

NestJS + TypeORM + PostgreSQL API 서버. Prefix `/v1`, Swagger `/docs`.
현재 범위: Auth·가입심사, Coins, Buy/Sell, Matching(Apply→Accept), Trade, 분쟁, 알림, 거래내역, 거래소(Market), 업체(Partners·CHARGE/REDEEM), 고객센터(Support), 관리자.
**현재 필요한 기능만** 단순하게 구현한다.

경로별 상세 규칙은 `.claude/rules/`에 있고, 해당 파일을 다룰 때 자동으로 적용된다(Cursor `.cursor/rules/`에서 이전, 2026-12-06).

## 명령어

```bash
npm run start:dev          # 개발 서버
npm test                   # 단위 테스트 (jest)
npm run test:int           # Postgres 통합 테스트 (docker-compose.test.yml)
npx tsc --noEmit -p tsconfig.json   # spec 포함 타입 체크
npm run lint
npm run migration:generate / migration:run   # 앱도 기동 시 밀린 마이그레이션을 적용한다 (synchronize 없음)
```

## 코딩 전에 문서부터 (P0 구현 메모)

`docs/p0/`는 스펙 초안이 아니라 **현재 구현 기준** 메모다. 추가·수정 전에 해당 파일을 Read로 연다. 문서와 코드가 다르면 **코드를 따르고** 불일치를 알린다.

| 작업 | 문서 |
|---|---|
| 공통 패턴·예외·lock | `docs/p0/README.md` |
| Auth / JWT / 세션 | `docs/p0/p0-1-auth.md` |
| 가입·심사 | `docs/p0/p0-2-registration.md` |
| Wallet / Lot / Ledger | `docs/p0/p0-3-coins.md` |
| Buy/Sell 주문 | `docs/p0/p0-4-orders.md` |
| 매칭 | `docs/p0/p0-5-matching.md` · Apply→Accept는 `docs/p0/p0-5b-seller-accept.md` (`p0-5b-m1-m4-plan.md`는 완료된 지시서) |
| Trade 진행 | `docs/p0/p0-6-trade.md` |
| 분쟁 | `docs/p0/p0-7-disputes.md` (정책 UX는 front `docs/process/trade-disputes.md`) |
| 관리자 기반 | `docs/p0/p0-admin-foundation.md` |
| 알림 | `docs/p0/p0-notifications.md` |
| 거래내역 | `docs/p0/p0-transactions.md` |
| 머니 플로우 하드닝 | `docs/p0/security-money-flow-hardening.md` |
| 업체·Client·CHARGE/REDEEM 게이트 | `docs/p0/p0-partner-admin-onboarding.md` · front `docs/domains/merchant.md` |
| 어드민 대시보드 (회원·업체 집계) | `docs/p0/p0-admin-dashboard.md` (계약, 구현 중) |
| 고객센터 | front `docs/domains/support.md` |

ERD: `brit_erd_v4_mvp_45_tables.md`. 문서에 없는 계층(use-case, StateService, Repository 래퍼)을 만들지 않는다.

## 최우선 원칙

1. 단순한 구조 2. 일관된 코드 패턴 3. 명확한 책임 분리 4. 동일한 의미 → 동일한 표현
5. 트랜잭션 안정성 / 데이터 무결성 6. 테스트 가능한 모듈 7. **과도한 추상화 금지**

새 라이브러리 추가 전 NestJS/기존 스택으로 해결 가능한지 확인한다.

금지하는 과설계: 불필요한 인터페이스/추상 클래스 계층, 단순 CRUD용 복잡한 패턴, 구현체 1개인 Factory/Strategy, 범용 Repository 래퍼, 의미 없는 Manager/Handler/Processor, 과도한 CQRS, 불분명한 미래 기능 선구현.

## 디렉터리 구조

파일 유형별(`controllers/`, `services/`)이 아니라 **도메인별**로 둔다.

```text
src/
├─ config/
├─ common/          # decorators, dto, filters, guards, types, utils
├─ database/        # data-source, migrations, seeds
└─ modules/
   admins · auth · banks · coins · market · matching · notifications
   orders · partners · support · trades · transactions · users
```

- Enum: 소유 도메인의 `domain/enums/`
- Entity: `infrastructure/entities/`
- Service에 TypeORM Repository를 직접 주입한다. 포트/어댑터·Repository 래퍼 금지.
- 코드 없는 빈 디렉터리/파일을 미리 만들지 않는다.

## 모듈 설계

- **한 도메인 = 한 모듈 소유**. 사용자 데이터는 `UsersModule`만 소유.
- 관리자 사용자 API는 `AdminUserController` + `UserService` (별도 AdminUserService 금지).
- **다른 모듈 Repository 직접 주입 금지**. Service를 통해서만 접근.
- **예외**: Matching·Trades는 Orders 순환을 피하려고 Buy/Sell 엔티티를 `TypeOrmModule.forFeature`로 직접 쓴다. 다른 도메인으로 넓히지 않는다.
- 금액은 전부 bigint 문자열, 연산은 `coin-amount.util.ts`. 완료된 원장 행은 UPDATE/DELETE로 고치지 않는다.

## 구현 순서

1. 기존 디렉터리·유사 도메인 패턴 확인
2. 기존 Enum/공통 타입/같은 의미의 컬럼·DTO 검색
3. 기존 예외·응답 규칙 확인
4. 새 추상화가 정말 필요한지 검토
5. Entity + DTO Validation + Service 검증 + DB Constraint + 예외 + Swagger + 테스트 + Migration을 **함께** 구현

한 변경에 하나의 목적만. 업무 규칙이 불명확하면 추측하지 말고 확정/가정/추후결정/제외를 구분해 묻는다.
