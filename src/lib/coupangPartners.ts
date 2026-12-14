/**
 * 쿠팡 파트너스 "여행 준비물" 링크 — 작업지시서 2026-12-14_coupang-gear-slot.
 *
 * env `NEXT_PUBLIC_COUPANG_GEAR_LINKS`(JSON 배열)에서만 읽는다. 상품명·링크는
 * 코드에 하드코딩하지 않는다. 비었거나 깨졌으면 빈 배열 → TravelGearLinks 는 렌더 0.
 * 링크는 공개 값이다(파트너스 API 비밀키는 절대 NEXT_PUBLIC 에 두지 않는다).
 *
 * 예: [{"label":"여행용 멀티 어댑터","url":"https://link.coupang.com/...","kind":"adapter"}]
 */
export interface GearLink {
  label: string;
  url: string;
  kind: string;
}

const MAX_LINKS = 8;

/** 순수 파싱 — 유효한 항목만 남긴다. 깨진 JSON 이면 빈 배열 + console.warn 1회. */
export function parseGearLinks(raw: string | undefined | null): GearLink[] {
  const text = (raw ?? "").trim();
  if (!text) return [];
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    warnOnce("NEXT_PUBLIC_COUPANG_GEAR_LINKS 가 올바른 JSON 이 아니라 준비물 링크를 숨깁니다.");
    return [];
  }
  if (!Array.isArray(data)) {
    warnOnce("NEXT_PUBLIC_COUPANG_GEAR_LINKS 는 JSON 배열이어야 합니다.");
    return [];
  }
  const out: GearLink[] = [];
  for (const item of data) {
    if (typeof item !== "object" || item === null) continue;
    const o = item as Record<string, unknown>;
    const label = typeof o.label === "string" ? o.label.trim() : "";
    const url = typeof o.url === "string" ? o.url.trim() : "";
    const kind = typeof o.kind === "string" && o.kind.trim() ? o.kind.trim().slice(0, 40) : "other";
    if (!label || !/^https:\/\//i.test(url)) continue;
    out.push({ label: label.slice(0, 40), url, kind });
    if (out.length >= MAX_LINKS) break;
  }
  return out;
}

let warned = false;
function warnOnce(msg: string) {
  if (warned) return;
  warned = true;
  console.warn(msg);
}

/** 테스트용: 경고 1회 플래그 초기화. */
export function resetGearWarnForTest() {
  warned = false;
}

// process.env.NEXT_PUBLIC_* 는 정적 참조여야 Next 가 번들에 인라인한다(affiliates.ts 방식).
const RAW = process.env.NEXT_PUBLIC_COUPANG_GEAR_LINKS;
let cached: GearLink[] | null = null;

export function coupangGearLinks(): GearLink[] {
  if (cached === null) cached = parseGearLinks(RAW);
  return cached;
}
