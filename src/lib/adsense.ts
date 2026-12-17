/**
 * Google AdSense 설정 — 작업지시서(2026-12-14, "트레쥴 수익화·SEO 점검") 초안.
 *
 * 지금까지 트레쥴은 제휴(트립닷컴·클룹·eSIM)만 붙어 있고 **디스플레이 광고가
 * 전혀 없었다**(코드에 adsbygoogle/gtag 등 0건). 이 파일은 광고 슬롯을
 * "환경 변수만 채우면 켜지는" 형태로 붙이기 위한 설정이다.
 *
 * 왜 NEXT_PUBLIC_ 인가: 광고 코드 페이로드는 브라우저에서 실행되므로
 * 클라이언트 번들에 인라인돼야 한다(비밀 값 아님 — 애드센스 게시자 ID는
 * 광고 태그에 그대로 노출되는 공개 값이다).
 *
 * 값이 비어 있으면 AdSlot 은 아무것도 렌더하지 않고 /ads.txt 도 404 다 —
 * 애드센스 승인 전에도 안전하게 배포할 수 있다(승인 뒤 env 만 채우면 켜짐).
 *
 * ⚠️ 트레쥴의 기존 게시자 ID(pub-8293919069319745)는 **maeilg.com** 으로
 * 신청해 2026-08-14 "사이트에 광고를 게재할 수 없습니다" 반려를 받은 계정이다.
 * tradule.co.kr 은 아직 애드센스에 사이트로 제출된 기록이 없다(네이버 메일
 * 확인). 즉 이 코드만 넣어도 광고가 뜨지는 않고, 아래 순서가 필요하다:
 *   1) 애드센스 > 사이트 > tradule.co.kr 추가 → 소유 확인
 *   2) 이 코드 배포(광고 코드가 사이트에 있어야 심사가 된다)
 *   3) 사이트 검토 요청 → 승인되면 광고 게재 시작
 */

/** "ca-pub-0000000000000000" 형태만 유효로 본다(오타·공백 방지). */
export const AD_CLIENT = (process.env.NEXT_PUBLIC_ADSENSE_CLIENT ?? "").trim();

/** 본문 중간(글 흐름 안) 광고 단위 — 애드센스 콘솔에서 만든 광고 단위 ID. */
export const AD_SLOT_INLINE = (process.env.NEXT_PUBLIC_ADSENSE_SLOT_INLINE ?? "").trim();

/** 본문 끝(다음 콘텐츠로 넘어가기 전) 광고 단위. */
export const AD_SLOT_BOTTOM = (process.env.NEXT_PUBLIC_ADSENSE_SLOT_BOTTOM ?? "").trim();

export type AdSlotKind = "inline" | "bottom";

export function adsenseClientId(): string | null {
  return /^ca-pub-\d{16}$/.test(AD_CLIENT) ? AD_CLIENT : null;
}

export function adsenseSlot(kind: AdSlotKind): string | null {
  const raw = kind === "inline" ? AD_SLOT_INLINE : AD_SLOT_BOTTOM;
  // 광고 단위 ID 는 10자리 숫자(과거 8~10자리) — 숫자만 허용.
  return /^\d{8,12}$/.test(raw) ? raw : null;
}

/**
 * /ads.txt 본문. 애드센스 승인 뒤 AdSense > 사이트 > ads.txt 에서 확인할 수 있는
 * "google.com, pub-…, DIRECT, f08c47fec0942fa0" 한 줄과 같은 형식이다.
 * 게시자 ID 는 클라이언트 ID 에서 ca- 접두만 떼어 만든다(별도 env 불필요).
 */
export function adsTxtBody(): string | null {
  const client = adsenseClientId();
  if (!client) return null;
  return `google.com, ${client.replace(/^ca-/, "")}, DIRECT, f08c47fec0942fa0\n`;
}
