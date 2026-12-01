import { createHash, createHmac, timingSafeEqual } from "node:crypto";

/**
 * 작업지시서 2026-12-01 "사진 프록시 마무리" §1① — /api/discover/spot-photo 는 서버가 내려준(서명된) q 만 받는다.
 * 서명 = HMAC-SHA256(q) 앞 16자, 키는 이미 있는 next-auth 비밀값(AUTH_SECRET / NEXTAUTH_SECRET). 새 환경변수는 만들지 않는다.
 * 같은 q → 같은 sig(결정적)이라 CDN 1일 캐시 키가 유지된다. 비밀값이 없으면(로컬) 검사를 건너뛴다.
 */
export const SPOT_PHOTO_Q_MAX = 80;

/** 라우트가 q 를 읽는 방식(trim + 80자)과 같게 맞춘다 — 서명·검증이 같은 문자열을 보게 한다. */
export function normalizeSpotPhotoQ(q: string): string {
  return q.trim().slice(0, SPOT_PHOTO_Q_MAX);
}

function secret(): string | null {
  return process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET || null;
}

export function signSpotPhotoQ(q: string): string | null {
  const key = secret();
  if (!key) return null;
  return createHmac("sha256", key).update(normalizeSpotPhotoQ(q)).digest("hex").slice(0, 16);
}

/** 비밀값이 없으면 true(검사 생략). 있으면 sig 가 정확히 맞을 때만 true. */
export function verifySpotPhotoSig(q: string, sig: string | null | undefined): boolean {
  const expected = signSpotPhotoQ(q);
  if (expected === null) return true;
  if (!sig || sig.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(sig), Buffer.from(expected));
}

/** 서버가 라이브 스팟에 실어 보내는 사진 URL. 비밀값이 없으면 sig 없이(로컬). */
export function signedSpotPhotoUrl(q: string): string {
  const n = normalizeSpotPhotoQ(q);
  const sig = signSpotPhotoQ(n);
  return `/api/discover/spot-photo?q=${encodeURIComponent(n)}${sig ? `&sig=${sig}` : ""}`;
}

/** place_candidate_cache 키 — q 해시(원문 이름은 DB 에 두지 않는다). */
export function spotPhotoPidKey(q: string): string {
  return `spot-photo-pid:${createHash("sha256").update(normalizeSpotPhotoQ(q)).digest("hex").slice(0, 32)}`;
}
