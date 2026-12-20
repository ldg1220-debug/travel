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

## 후속 확장 (2026-12-18, 피클 지시) — 2단계 팔로우 유도 DM + 다중 계정

인포크링크처럼 **댓글 → DM의 [팔로우 완료! 링크 받기] 버튼 → 링크 전달** 구조를
`@k.secret.sauce`·`@tradule.official` 두 계정에 먼저 쓰기로 확정해 추가했다.

- **다중 계정 분기** — `INSTAGRAM_ACCOUNTS_JSON`으로 계정(웹훅 `entry.id` = Instagram 전문 계정 ID)별
  키워드·링크 허브·키워드별 링크·모드·문구·토큰(`tokenEnv`)을 설정한다. 항목이 없으면 기존
  `LINK_HUB_URL`·`INSTAGRAM_SYSTEM_USER_TOKEN`·`INSTAGRAM_TRIGGER_KEYWORDS` 단일 설정으로
  그대로 동작(하위 호환, 모든 `entry.id` 허용). 설정에 없는 IG 계정은 발송하지 않고 스킵한다.
- **1단계 (댓글/DM 키워드)** — `replyMode: "follow_gate"`(또는 `keywordModes`로 키워드별)이면
  링크 없이 `팔로우 후 아래 버튼을 누르시면 바로 {topic} 링크를 보내드려요!` 안내를 비공개
  답장(댓글) 또는 DM으로 보내고, Quick Reply 버튼 `[팔로우 완료! 링크 받기]`(payload
  `ig_follow_v1:<키워드>`)를 붙인다. 공개 댓글에는 링크를 넣지 않는다.
- **2단계 (버튼 클릭)** — `messaging[].postback` 또는 `messaging[].message.quick_reply.payload`
  웹훅을 받아 계정 설정의 키워드별 링크(없으면 링크 허브)와 대가성 안내(`affiliate`면
  "이 게시물은 쿠팡 파트너스 활동의 일환으로, 이에 따른 일정액의 수수료를 제공받습니다." 또는 계정 지정 문구)를 담은
  최종 DM을 보낸다. 1단계가 남긴 24시간 쿨다운에는 막히지 않도록 이 이벤트만 쿨다운을
  건너뛰고, 같은 사람이 같은 날 같은 키워드 버튼을 연타해도 날짜 기준 결정적 이벤트 키로
  1회만 보낸다. 수신거부·시간대(08~21 KST)·중복 이벤트 방지는 그대로 적용한다. 대가성 안내는
  링크보다 먼저 보낸다(공정위 심사지침의 "제목 또는 첫 부분" 표시).

## 후속 수정 (2026-12-19, Cowork 검토 반영)

- **대가성 안내 기본 문구** — "링크에는 쿠팡 파트너스 등 제휴 수수료가 포함될 수 있어요."(조건부·
  불확정 표현)를 쿠팡 파트너스 권장 문구 "이 게시물은 쿠팡 파트너스 활동의 일환으로, 이에 따른
  일정액의 수수료를 제공받습니다."로 교체했다. 계정별 `affiliateDisclosure`로 다른 문구를 쓰면
  그 값이 우선한다.
- **대가성 안내 위치** — 링크 뒤 맨 아래에 두지 않고 링크보다 먼저(첫 부분) 보내도록
  `buildLinkMessage()` 순서를 바꿨다. 테스트로 문구와 순서를 고정했다.
- **`.env.example` 오타** — `INSTAGRAM_TOKEN_TRAUDULE_OFFICIAL` → `INSTAGRAM_TOKEN_TRADULE_OFFICIAL`,
  기본 문구·예시 JSON도 새 문구로 맞췄다.

## 후속 수정 (2026-12-20, 피클) — Instagram API with Unified Login 대응

2026-12-20 배포 과정에서 확인된 사실: 이 앱(`Tradule Auto DM`, 2026-12-15 생성)은 Meta 최신
**Instagram API with Unified Login** 방식만 쓸 수 있다. 대시보드에 "최신 앱에서는 Instagram
로그인이 포함된 API 설정을 사용할 수 없습니다 — 대신 앱이 통합된 로그인이 포함된 API 설정을
사용합니다."가 뜨고, 구 "Instagram API with Instagram Login" 탭이 없다.

- **호스트** — Unified Login 의 API 호스트는 `graph.facebook.com` 이다(`graph.instagram.com` 은
  이 앱의 토큰을 거부: `Invalid OAuth access token - Cannot parse access token`). `GRAPH_BASE` 를
  `https://graph.facebook.com` 으로 바꿨다.
- **API 버전** — 대시보드·문서 예시에 맞춰 `GRAPH_API_VERSION` 을 `v23.0` → `v27.0`.
- **토큰** — Instagram User access token(60일) 대신 **Business Integration System User Access Token
  (SUAT)**. 비즈니스 포트폴리오(트레쥴)의 Login URL 로 로그인 → `redirect_uri` 를 포함해
  `graph.facebook.com/v27.0/oauth/access_token` 으로 code 교환. 구성의 토큰 유형이
  "시스템 사용자 액세스 토큰 · 만료 안 됨"이라 갱신이 필요 없다.
- **권한** — `instagram_basic` · `instagram_manage_messages` · `instagram_manage_comments`
  (구 `instagram_business_*` 대신). 구성(Config ID `30205850565685822`)도 이 3개만 요청한다.
- **계정 ID 확인** — `GET /v27.0/me/assigned_instagram_accounts?fields=id,username`.
  계정별 구독은 `POST /v27.0/{ig-user-id}/subscribed_apps?subscribed_fields=comments,messages,messaging_postbacks`.
- **웹훅 본문** — Unified Login 은 Facebook Login for Business 형식이라 댓글 ID 가
  `value.comment_id` 로 온다(구 Instagram Login 은 `value.id`). `collectTasks` 가
  `comment_id` 우선, 없으면 `id` 를 읽는다. DM·버튼 이벤트(`entry[].messaging[]`) 구조는 같다.
- **테스터 초대** — 개발 모드에서 테스트 토큰을 만들려면 대시보드 "계정 추가"로 Facebook 개발자
  계정을 Instagram 테스터로 초대하고, 같은 Meta 계정의 Instagram(웹 `accounts/manage_access/`
  의 "테스터 초대")에서 수락해야 한다. 대신 앱을 게시하고 비즈니스 포트폴리오(트레쥴)에
  Instagram 계정(`@tradule.official`)을 추가해 Login URL 로 연결할 수도 있다(2026-12-20 이 경로로
  연결).

## 후속 개편 (2026-12-20, 피클) — 버튼 템플릿 카드로 전환

Quick Reply 칩은 데스크톱 웹·메시지 요청함에서 보이지 않아(2026-12-20 실측) 비팔로워 유입이
많은 `follow_gate` 에서 버튼이 안 보일 위험이 있었다. Meta Instagram Messaging API 의
**버튼 템플릿**(`message.attachment.type = "template"`, `payload.template_type = "button"`)으로
바꿔 모바일 인스타 앱에서 버튼 카드로 렌더되게 했다.

- **1단계(`follow_gate`)** — `postback` 버튼 하나. 본문
  "아래 버튼을 눌러 팔로우 여부를 확인해주세요. 확인 후 요청하신 정보를 보내드릴게요."
  (+ `그만 받으시려면 "그만"이라고 답장해 주세요.` 수신거부 안내),
  버튼 제목은 계정 `followButtonLabel` 또는 기본 `팔로우 확인`, payload `ig_follow_v1:<키워드>`.
  버튼 클릭은 `messaging_postbacks` 웹훅(`messaging[].postback.payload`)으로 와서
  `parseFollowGatePayload` 가 키워드를 복원하고 2단계를 보낸다.
- **2단계(`follow_gate` 완료) · `instant`** — `web_url` 버튼 하나.
  제목은 `{topic} 바로가기`(예: `특가 바로가기`, `레시피·재료 바로가기`, `트레쥴 바로가기`, 20자 제한),
  `url` 은 링크 허브(키워드별 링크가 있으면 그쪽). 본문에는 자동 안내 고지 + (제휴 시)
  쿠팡 파트너스 대가성 문구를 버튼 안내보다 먼저 넣고, 링크 주소는 본문이 아니라 버튼이 연다.
- **제한** — 버튼 템플릿은 Meta 문서상 인스타 **모바일 앱에서만** 렌더된다(웹 버전 미지원).
  버튼 제목 20자 · 본문 640자 · 버튼 3개 · postback payload 1000자 제한을 코드에서 지킨다.
- **`instant` 모드도 같은 카드** — 댓글 비공개 답장·DM 답장 모두 링크 버튼 카드로 보낸다.
  수신거부 확인·공개 답글만 기존처럼 일반 텍스트다.
- **Unified Login 메시징 웹훅 모양** — 2026-12-20 실측에서 Unified Login(Facebook Login for
  Business)은 버튼 클릭(postback)을 `entry[].messaging[]` 이 아니라
  `entry[].changes[field=messaging_postbacks].value` 로 보냈다(`messages` 도 같은 `changes` 형식).
  `collectTasks` 가 `messaging[]`(Instagram Login 형식)와 `changes[field=messages|messaging_postbacks]`
  두 모양을 모두 읽고, 앱 대시보드의 `messaging_postbacks` Webhook 필드 구독도 켜 두었다.
- **웹 버튼 클릭 추락 처리** — 인스타그램 웹에서 버튼을 누르면 postback payload 없이
  버튼 제목(`팔로우 확인`)만 일반 메시지로 오는 경우가 있어, 계정의 `followButtonLabel`(기본
  `팔로우 확인`)과 같은 메시지도 2단계 완료로 본다(기본 키워드는 계정에서 follow_gate 인 첫 키워드).
