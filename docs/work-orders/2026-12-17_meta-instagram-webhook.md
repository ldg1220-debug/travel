# 지시서 — Meta Instagram 자동 DM·댓글 웹훅 (2026-12-17, 피클)

근거: 트레쥴 Meta 비즈니스 인증 최종 통과(2026-12-17 10:07 `인증됨`). 앱 `Tradule Auto DM`
(App ID `1035461175630177`)이 받는 댓글·DM 웹훅을 처리할 서버가 아직 없다 —
`work/meta-app-review/tradule-app-review-dossier.md` §2.2(동작 흐름) · §2.4(권한↔기능) ·
§5.3(배포 후 개발 작업)의 1번.

## §1

- `src/app/api/instagram/webhook/route.ts`: `GET`(hub.mode/hub.verify_token 검증 → hub.challenge
  평문) + `POST`(`X-Hub-Signature-256` HMAC-SHA256 검증 → 200 먼저, 처리 `after()`).
- `src/lib/server/instagramWebhook.ts`: 서명 검증 · 이벤트 정규화 · 키워드 판정 · 문구 생성(순수).
- `src/lib/server/instagramReply.ts`: 발송 흐름(Graph API) — 댓글은 비공개 답장(링크) + 공개 답글,
  DM 은 답장 1회. 토큰·링크 미설정이면 크래시 없이 스킵.
- `src/lib/server/instagramReplyStore.ts`: 중복(이벤트 1회성) · 수신자 24시간 쿨다운 · 수신거부 기록.
- `src/server/db/schema.sql`: `instagram_auto_replies`, `instagram_opt_outs`.
- `.env.example`: `META_WEBHOOK_VERIFY_TOKEN`, `META_APP_SECRET`, `INSTAGRAM_SYSTEM_USER_TOKEN`,
  `LINK_HUB_URL`(+ 선택 `INSTAGRAM_TRIGGER_KEYWORDS`).

## 지시서에 없던 판단

- 발송 시간대 08:00~21:00 KST 제한(dossier §5.5 광고성 정보 야간 발송 금지).
- 사람 단위 24시간 쿨다운·수신거부 — "중복 응답 방지"를 댓글 단위에서 사람 단위로 넓혔다.
- 30일 기록 정리는 새 크론 대신 기존 `/api/cron/purge-deleted-accounts` 에 얹었다.

## 하지 않는 것

- OAuth 콜백(`/api/instagram/callback`)과 토큰 자동 갱신 — 다음 PR.
- 댓글 자동 소통(링크 허브 DM 외의 커뮤니티 댓글) — 스케줄 `💬 SNS 댓글 소통 네트워킹` 이 계속 맡는다.

## 후속 수정 (2026-12-17, Cowork 검토 반영)

- 수신거부가 24시간 쿨다운에 막히던 문제: `claim()` 에 `bypassCooldown` 을 넣어, "그만" 은
  쿨다운 검사만 건너뛰고 이벤트 1회성·수신거부 기록은 그대로 적용한다. 링크 DM 직후 "그만"
  → opt-out 기록 → 이후 무발송 시나리오를 테스트로 고정했다.
- 수신거부 확인 문구: 영구 차단인데 "다시 주시면 안내드릴게요" 라고 적혀 있어
  "자동 안내를 멈췄어요. 이후로는 다시 안내드리지 않아요." 로 수정.
