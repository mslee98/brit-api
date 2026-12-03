# 머니 플로우 위험 하드닝

작성일: 2026-11-24  
범위: `brit-front` 매칭·거래 · 업체 연결 · 충전·환전 + `brit-api` / `brit-sample-shop`  
목적: 위험 검토 결과를 SoT로 남기고, **작은 블록 단위**로 고쳐 나간다. 진행되면 이 문서의 체크만 갱신한다.

범례

- `[ ]` 미착수
- `[~]` 부분 완료 (가드만 / 문서만 / 테스트 일부)
- `[x]` 해당 블록 완료
- **API** / **FE** / **Sample** / **DOC**

관련: [p0-5-matching.md](./p0-5-matching.md), [p0-5b-seller-accept.md](./p0-5b-seller-accept.md), [p0-6-trade.md](./p0-6-trade.md), [brit-front/docs/roadmap/backlog-checklist.md](../../../brit-front/docs/roadmap/backlog-checklist.md)

---

## 0. 한 줄 결론

프론트는 대체로 UI 경계다. **금액·상태·코인 이동의 위험은 API 상태머신·레거시 엔드포인트·파트너 연동**에 있다. 프론트가 `apply`만 써도 JWT 클라이언트가 열린 API를 치면 우회된다.

---

## 1. 프로세스 맵 (검토 기준)

| 구간 | 정상 경로 | SoT |
|------|-----------|-----|
| 매칭 | Buy 생성 → `apply` → 판매자 Accept → Trade | API |
| 거래 | 입금 신고 → 판매자 confirm → 코인 이전 | API (입금은 명예 시스템) |
| 업체 연결 | link-session → embed 로그인 → 승인 → code exchange | API + partner secret |
| 충전 | Intent → embed lock/PIN → hold → Operations → settle | API |
| 환전 | Intent(금액 필수) → PIN → redeem hold → settle | API |

잘 된 통제(유지): Apply 멱등, Trade 당사자 검사, confirm 이중 TX + ledger 유니크, Intent 금액 lock, Exchange 멱등, Production charge/redeem 이중 게이트, webhook HMAC, SDK에 partner secret 없음.

---

## 2. 발견 사항 (우선순위)

| ID | 심각도 | 요약 | 위치 (대표) |
|----|--------|------|-------------|
| R1 | Critical | 레거시 `POST /buy-orders/:id/match`가 판매자 Accept 없이 Trade·계좌 스냅샷 생성 | `buy-order.controller` (410) · 본문 삭제 B12 |
| R2 | High | 쌍방취소(`CANCELLATION_*`) 중에도 `confirmPayment` 가능 | `trade.service` `confirmPayment` / `computeActions` |
| R3 | High | Intent `authorize`가 plain save → 이중 승인 레이스·`USER_AUTHORIZED` 고착 | `partner-payment-intents.service` |
| R4 | High | Production webhook/ops URL에 link-local·메타데이터 IP 미차단 (SSRF) | `partner-*-url.util` |
| R5 | High(잠복) | Sell cancel 후 reservation `release`가 `CANCELLED→OPEN` 부활 가능(지갑 재lock 없음) | `sell-order.service` · `trade-request-reservation` |
| R6 | High(통합) | sample-shop이 `memberKey`만으로 Intent 생성 가능 | `brit-sample-shop/server` |
| R7 | Medium | `rematchCount` 미증가 → rematch 상한 무력 | `trade.service` `updateBuyOrderOnCancel` |
| R8 | Medium | Apply `origin`을 클라이언트가 조작 가능 | `ApplyBuyOrderDto` |
| R9 | Medium | Embed Intent get/status/cancel 소유권 약함 (정보 노출·취소 DoS) | `getForEmbed` / `cancel` / `statusForEmbed` |
| R10 | Medium | 동시 active Buy 한도가 프론트 UX만 | Buy 생성 경로 (B9에서 서버 강제) |
| R11 | Medium | 분쟁 증빙 저장이 authz보다 먼저 | `postPartyDisputeEvidence` |
| R12 | Low | Embed·메인 JWT localStorage 공유(계정 혼동) | `authSession.store` — B13은 UX 완화, **세션 격리는 잔존** |
| R13 | Low | deep-link가 tradeId만으로 네비 (API authz는 있음) | `navigateFromDeepLink` |
| R14 | Product | 입금 신고+확인 명예 시스템 (허위 신고·오인 confirm) | 설계상 잔존 |

---

## 3. 수정 블록 (작은 단위)

한 블록 = 한 PR 크기. 구현 전 이 표를 `[~]`/`[x]`로만 갱신한다. **동시에 여러 Critical을 섞지 않는다.**

| 블록 | 상태 | 대상 | 작업 | Done 기준 |
|------|------|------|------|-----------|
| **B1** | `[x]` | R1 · API | `POST /match` 공개 진입 차단 (`MATCH_ENDPOINT_RETIRED`). 본문 삭제는 B12 | HTTP가 410/Gone + code. Front는 이미 apply만 사용 |
| **B2** | `[x]` | R2 · API | 쌍방취소 시작 후 `confirmPayment` 거부 + `canConfirmPayment=false` | requestCancellation 이후 confirm 409, actions 반영, 스펙 |
| **B3** | `[x]` | R3 · API | authorize를 `WHERE status=CREATED` 조건부 전이(+ hold 재시도/고착 해제) | 동시 PIN에도 Intent 1경로, USER_AUTHORIZED 고착 해소 |
| **B4** | `[x]` | R9 · API | Embed get/status/cancel에 ACTIVE link 소유자 강제 | 타인 JWT로 조회·취소 불가 |
| **B5** | `[x]` | R4 · API | Production URL 가드에 `169.254/16`·메타데이터·CGNAT·ULA (DNS rebinding은 후속) | 악성 URL 거부 테스트 |
| **B6** | `[x]` | R5 · API | cancel된 Sell은 `release`가 status를 OPEN으로 올리지 않음 + accept 시 CANCELLED 거부 | 부분 reserved 시나리오 스펙 |
| **B7** | `[x]` | R7 · API | REMATCH 시 `rematchCount++` | maxRematchCount 실제 동작 |
| **B8** | `[x]` | R8 · API | Apply `origin` 서버 결정(클라이언트 무시 또는 제거) | body origin 조작 무효 |
| **B9** | `[x]` | R10 · API | 사용자당 동시 active Buy 1건 (`MATCHING`/`REQUEST_PENDING`/`MATCHED`) | `ACTIVE_BUY_ORDER_EXISTS`. 판매자 동시 건·Trade 테이블 직접 카운트는 범위 밖 |
| **B10** | `[x]` | R11 · API | 분쟁 증빙: authz 후 저장 | 비당사자 write 불가 |
| **B11** | `[x]` | R6 · Sample/DOC | sample 세션 인증 또는 README 프로덕션 금지 + 레거시 `/api/charge` 정리 | 가이드가 Intent+세션을 전제 |
| **B12** | `[x]` | R1 cleanup · API | `MatchingService.selectMatch` 삭제·스펙 정리, p0-5 Apply 기준 개정 | 죽은 코드 제거. HTTP 410 유지 |
| **B13** | `[x]` | R12 · FE | Embed link/pay 계정 확인 게이트 (`useEmbedAccountConfirmation`) | 잘못된 계정 실수 감소. localStorage 공유(R12)는 잔존 |
| **B14** | `[x]` | R14 · DOC/Product | 입금 명예 시스템 정책 문서 | [trade-payment-honor-system.md](../../../brit-front/docs/process/trade-payment-honor-system.md) |

권장 순서: **B1→B14 완료.**

---

## 4. Front vs API 책임

| 위험 | Front만으로 충분한가? |
|------|------------------------|
| 금액·코인 이동 | 아니오 → API |
| 판매자 수락 우회 | 아니오 → `/match` 410 (B1) + 본문 삭제 (B12) |
| 동시 active Buy | 아니오 → 서버 1건 (B9). FE 배너는 UX만 |
| Intent 소유권 | API B4 + Embed 계정 확인 B13 |
| Embed·메인 세션 공유 | FE 확인 UX(B13)만. 스토리지 격리는 후속 |
| sample memberKey | 파트너 서버 세션 신뢰 (B11) |

`VITE_USE_MOCK=true` 프로덕션 빌드 금지 (로컬 잔액 조작).

---

## 5. 변경 로그

| 날짜 | 블록 | 내용 |
|------|------|------|
| 2026-11-24 | DOC | 본 문서 초안 + backlog 링크 |
| 2026-11-24 | B1 | `BuyOrderService.selectMatch` → `MATCH_ENDPOINT_RETIRED` (Gone) |
| 2026-11-24 | B2 | 쌍방취소 중 confirm 차단 + `canConfirmPayment` |
| 2026-11-24 | B3 | authorize 조건부 CREATED→USER_AUTHORIZED, hold 재시도, TTL로 고착 만료 |
| 2026-11-24 | B4 | Embed get/status/cancel ACTIVE link 소유자 강제 |
| 2026-11-24 | B5 | `isForbiddenProductionHost` — 169.254·메타데이터·CGNAT·ULA |
| 2026-11-24 | B6 | CANCELLED Sell release 부활 방지 + accept 가드 + 지갑 unlock |
| 2026-11-24 | B7 | REMATCH 시 `rematchCount++` |
| 2026-11-24 | B8 | Apply origin 서버 결정 (body 무시) |
| 2026-11-24 | B9 | 동시 active Buy 1건 (`ACTIVE_BUY_ORDER_EXISTS`) |
| 2026-11-24 | B10 | 분쟁 증빙 authz → 저장 순서 |
| 2026-11-24 | B11 | sample 서버 세션 + 레거시 `/api/charge` 410 |
| 2026-11-24 | B12 | `MatchingService.selectMatch` 삭제, p0-5 Apply 중심 개정 |
| 2026-11-24 | B13 | Embed link/pay `EmbedAccountConfirmStep` |
| 2026-11-24 | B14 | `trade-payment-honor-system.md` + p0-6 링크 |
| 2026-11-24 | cleanup | §4·B9 문구 정합, `/match` Swagger 410, B13 훅, R12 잔존 명시 |
