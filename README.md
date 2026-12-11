# brit-api

Brit 백엔드 (Nest.js). NT(Vite)와 형제 경로에 둡니다.

```text
이민성/
  NT/
  brit-api/   ← 여기
```

## 실행

```bash
cp .env.example .env
npm install
npm run start:dev
```

- Health: `GET http://localhost:3000/v1/health`
- 닉네임: `GET http://localhost:3000/v1/auth/nickname/check?nickname=테스트`
- 가입: `POST http://localhost:3000/v1/auth/signup` (현재 DB 미연동 → 501)

## 로컬 샘플 데이터

```bash
npm run seed:sample   # API 서버(PORT, 기본 3000)가 떠 있으면 실행을 거부해요
```

- 개발 DB(`brit`)를 `migrations`·`banks`만 남기고 비운 뒤 다시 채워요. 운영 환경이거나 DB 이름이 `brit`가 아니면 실행을 거부해요. 실행할 때마다 오늘 기준으로 다시 만들어요.
- 오늘 진행 중인 흐름(거래 T1~T8, 분쟁, 가입 심사, 계좌 변경, 고객센터, 업체 충전·환전, 업체 결과 확인, DEMOMALL 도메인 이전)은 실제 서비스로 만들어요.
- 대시보드 비교용 과거 이력(2026-01-01~어제, `hist*` 회원)은 SQL로 시각을 지정해 넣어요. 이 회원들의 거래는 지갑·원장과 연결되지 않아요.
- 정산서는 기간마다 마감 직후 발행한 것으로 만들어요. 입금·배분·반환·증빙이 들어가고, 연체 정산서도 남아요.
- 샘플 샵 `.env`의 연동 키 4줄을 새 값으로 바꾸고 `.data/*.json`을 지워요. 샘플 샵은 다시 시작해야 해요.
- 계정: `sysadmin`은 `SEED_SYS_ADMIN_PASSWORD`를 써요. 나머지 계정의 공통 비밀번호는 `SEED_SAMPLE_PASSWORD`(기본 `rhdxhd12!@`, 「공통12!@」를 영문 자판으로 친 값)이고 PIN은 `611390`이에요. 계정별 역할은 실행 끝에 표로 출력돼요.

## NT 연결

로컬 Vite가 `/v1`·`/assets`를 이 서버로 프록시합니다. 프론트는 same-origin 상대경로를 쓰고, `VITE_USE_MOCK=true`일 때만 mock입니다.

## P0 구현 메모

단계별 API·예외·패턴·주의점: [`docs/p0/README.md`](docs/p0/README.md).

## 다음 작업

1. Postgres (`user_profiles` / `banks` / `user_roles`) 연결
2. `AuthService.completeSignup` 실구현 (Auth 유저 + profile + CONSUMER role)
3. OCTOMO 프록시 모듈
4. 로그인·세션 JWT

스펙: `NT/docs/domains/api-spec.md`, `NT/docs/domains/auth.md`
