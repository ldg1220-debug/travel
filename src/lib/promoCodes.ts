import promoJson from "@/data/promoCodes.json";

/** 제휴사 할인 코드 — Travelpayouts 에서 공식으로 받은 것만 `src/data/promoCodes.json` 에 넣는다. 비어 있으면 칸이 안 보인다. */
export interface PromoCode {
  brand: string;
  code: string;
  description: string;
  url: string;
  startsAt: string;
  expiresAt: string;
  source: string;
}

export const PROMO_CODES: readonly PromoCode[] = promoJson as PromoCode[];

/** 기간 안(startsAt ≤ now < expiresAt)인 코드만. 날짜를 못 읽으면 숨긴다. */
export function activePromoCodes(list: readonly PromoCode[], now: Date = new Date()): PromoCode[] {
  const t = now.getTime();
  return list.filter((p) => {
    const s = Date.parse(p.startsAt);
    const e = Date.parse(p.expiresAt);
    return Number.isFinite(s) && Number.isFinite(e) && s <= t && t < e && Boolean(p.code && p.brand);
  });
}
