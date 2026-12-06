---
paths:
  - "src/**/*.ts"
  - "test/**/*.ts"
---

<!-- Cursor `brit-api/.cursor/rules/nestjs-api-auth.mdc`에서 이전(2026-12-06, 원본은 git 이력). 이 파일이 기준이다. -->

# NestJS Auth & API Rules

## Auth vs Users

- `AuthModule`: 로그인, 토큰 발급/갱신, 로그아웃, 비밀번호 검증, Guard/Strategy
- `UsersModule`: 생성, 조회, 프로필, 상태, 검색

AuthService는 User Entity를 직접 바꾸지 말고 `UserService` 사용.

JWT Payload 최소화: `sub`, `sid`, `role`, `status`, `tokenType`. 이름·전화·생년월일 등 개인정보 금지. Guard는 `user_sessions`를 DB에서 재검증.

전역 RBAC는 `UserRole` (`USER` / `ADMIN` / `SYS_ADMIN`). 업체별 권한은 `partner_members`가 소유(후속).

가입: 외부 본인인증 없음. `POST /v1/auth/register`는 PENDING 사용자·계좌·지갑을 만들고 **토큰을 발급하지 않는다**. 로그인은 `ACTIVE | PENDING | REJECTED` 허용, `SUSPENDED`/`WITHDRAWN` 차단. 거래는 `canTrade`(ACTIVE + ACTIVE 계좌).

엔드포인트·예외 code는 `docs/p0/`가 기준이다. 여기 목록을 새로 늘리지 말고 해당 단계 문서를 연다.

가입 시 외부 계좌인증 API는 두지 않는다. 계좌는 제출만 하고 `PENDING_APPROVAL`로 저장한다.
가입 TX에서 `USER_REGISTRATION_REQUESTED` 알림을 ACTIVE ADMIN/SYS_ADMIN에게 생성한다(관리자 0명이면 사건만).
관리자 정지·탈퇴 시 해당 사용자 ACTIVE 세션을 일괄 revoke한다. 탈퇴는 상태만 변경(익명화 없음).
URL에 과도한 동사 금지. REST 자원 중심. 명확한 명령만 동사 허용 (`POST /auth/login`, `POST .../confirm-payment`).

## 응답

공통 `{ success, data, message }` 래퍼를 Controller마다 쓰지 않음. HTTP 상태 코드로 성공 표현, 데이터만 반환.

- 단건: 객체 직접
- 목록: `{ items, pagination: { page, size, totalItems, totalPages } }`
- 생성: `201` (가입 등은 본문에 id/status 가능), 본문 없음 수정: `204`
- Wrapper 필요 시 Interceptor에서 일괄 적용

## 페이지네이션·검색

요청: `page`(기본 1), `size`(기본 20, max 100).  
혼용 금지: `limit`/`pageSize`/`take`/`rows`/`list`.

정렬 필드는 Enum 허용 목록 + 컬럼 맵핑. 임의 문자열 `orderBy` 금지.

## 예외

Nest 예외 또는 도메인 예외 사용. `throw new Error` / `return null` / `{ success: false }` 금지.

```ts
throw UserAdminDomainException.notFound();
// → new NotFoundException({ code: 'USER_NOT_FOUND', message: '사용자를 찾을 수 없어요.' })
```

도메인마다 `*DomainException` static factory. 메시지 해요체. 프론트는 `code`로 분기.

오류 응답: `statusCode`, `code`, `message`, `path`, `timestamp`.

프론트(NT)는 `code`를 `ApiError.code`로 매핑한다. (레거시 `error` 필드는 호환용으로 읽을 수 있음)

의미 없는 catch→재래핑 금지. catch는 DB→업무 오류 변환, 외부 API 변환, 보상/로그가 필요할 때만.

## Swagger

외부 API에 `@ApiTags`, `@ApiBearerAuth`, `@ApiOperation`, 응답 데코레이터. DTO에 `ApiProperty`/`ApiPropertyOptional`. Swagger와 Validation 조건 일치.
