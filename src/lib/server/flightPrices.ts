import { pool } from "./db";
import { buildFlightLink } from "../flightLinks";
import { cityByFlightCode, flightCityFor, flightOriginFor, ORIGIN_INTERNATIONAL } from "../flightCodes";
import { INDEXED_COURSES } from "../indexedCourses";
import { courseCanonicalPath } from "../coursePages";
import type { CourseDays } from "./courseBrief";

/**
 * 항공권 최저가(참고) — Travelpayouts Aviasales Data API(작업지시서 2026-12-01). 토큰(`TP_API_TOKEN`)은 서버에서만 읽고 헤더(X-Access-Token)로만 보낸다 —
 * 로그·에러·응답에 토큰을 싣지 않는다. 같은 노선은 6시간 캐시(place_candidate_cache 재사용, 스키마 변경 없음). 실패·토큰 없음·이상 응답은 조용히 null.
 */
const API = "https://api.travelpayouts.com/aviasales/v3";
export const FLIGHT_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const MIN_PRICE = 30_000;
const MAX_PRICE = 5_000_000;
const CACHE_PREFIX = "flight:v1:";

export interface LowestFare {
  price: number;
  currency: "KRW";
  departDate: string;
  returnDate: string | null;
  transfers: number;
  airline: string | null;
  foundAt: string | null;
  expiresAt: string | null;
  /** Aviasales 응답 link(절대 URL). */
  link: string | null;
}

export interface FlightCard {
  city: string;
  fromLabel: string;
  price: number;
  departDate: string;
  returnDate: string | null;
  transfers: number;
  /** 검색(found_at)으로부터 지난 일수 — 모르면 null. */
  daysAgo: number | null;
  url: string;
  provider: "trip" | "aviasales";
  /** true 면 사용자가 고른 날짜로 조회한 값, false 면 "최근 검색된 최저가"(날짜는 예시). */
  selected: boolean;
}

/** 사용자가 고른 날짜(검증을 마친 값). ret 가 null 이면 편도. */
export interface FlightDates {
  depart: string;
  ret: string | null;
}

export interface SpecialOffer {
  city: string;
  price: number;
  departDate: string | null;
  url: string;
  /** 해당 코스 페이지. */
  courseHref: string | null;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}/;
const asDate = (v: unknown): string | null => (typeof v === "string" && ISO_DATE.test(v) ? v.slice(0, 10) : null);
const asStr = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
const toAbsLink = (v: unknown): string | null => {
  const s = asStr(v);
  if (!s) return null;
  return /^https?:\/\//.test(s) ? s : `https://www.aviasales.com/${s.replace(/^\//, "")}`;
};

/** 응답 한 건 → LowestFare. 만료·0원·이상값·날짜 없음이면 null. */
export function parseFare(raw: unknown, now: Date = new Date()): LowestFare | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const price = Number(r.price ?? r.value);
  if (!Number.isFinite(price) || price < MIN_PRICE || price > MAX_PRICE) return null;
  const expiresAt = asStr(r.expires_at);
  if (expiresAt) {
    const e = Date.parse(expiresAt);
    if (!Number.isFinite(e) || e <= now.getTime()) return null;
  }
  const departDate = asDate(r.departure_at ?? r.depart_date);
  if (!departDate || departDate < now.toISOString().slice(0, 10)) return null;
  const transfers = Number(r.transfers ?? r.number_of_changes ?? 0);
  return {
    price: Math.round(price),
    currency: "KRW",
    departDate,
    returnDate: asDate(r.return_at ?? r.return_date),
    transfers: Number.isFinite(transfers) && transfers >= 0 ? transfers : 0,
    airline: asStr(r.airline),
    foundAt: asStr(r.found_at),
    expiresAt,
    link: toAbsLink(r.link),
  };
}

/** 응답 data 배열에서 가장 싼 유효 운임. */
export function pickLowestFare(json: unknown, now: Date = new Date()): LowestFare | null {
  const data = (json as { data?: unknown } | null)?.data;
  if (!Array.isArray(data)) return null;
  let best: LowestFare | null = null;
  for (const x of data) {
    const f = parseFare(x, now);
    if (f && (!best || f.price < best.price)) best = f;
  }
  return best;
}

/** 특가 응답 → 색인 코스 도시만, 도시당 가장 싼 1건, 가격순 최대 6개. */
export function pickSpecialOffers(json: unknown, now: Date = new Date(), limit = 6): SpecialOffer[] {
  const data = (json as { data?: unknown } | null)?.data;
  if (!Array.isArray(data)) return [];
  const byCity = new Map<string, SpecialOffer>();
  for (const x of data) {
    const r = (x ?? {}) as Record<string, unknown>;
    const city = cityByFlightCode(asStr(r.destination) ?? asStr(r.destination_airport));
    if (!city) continue;
    const price = Number(r.price ?? r.value);
    if (!Number.isFinite(price) || price < MIN_PRICE || price > MAX_PRICE) continue;
    const expiresAt = asStr(r.expires_at);
    if (expiresAt && !(Date.parse(expiresAt) > now.getTime())) continue;
    const departDate = asDate(r.departure_at ?? r.depart_date);
    if (departDate && departDate < now.toISOString().slice(0, 10)) continue;
    const course = INDEXED_COURSES.find((c) => c.region === city);
    const link = buildFlightLink({
      originCode: ORIGIN_INTERNATIONAL.code,
      destCode: flightCityFor(city)?.code ?? "",
      departDate: departDate ?? "",
      returnDate: asDate(r.return_at ?? r.return_date),
      aviasalesLink: toAbsLink(r.link)?.replace("https://www.aviasales.com/", "") ?? null,
      subId: `tradule_flight_special_${city}`,
    });
    const offer: SpecialOffer = {
      city,
      price: Math.round(price),
      departDate,
      url: link.url,
      courseHref: course ? courseCanonicalPath(course.region, course.days as CourseDays) : null,
    };
    const prev = byCity.get(city);
    if (!prev || offer.price < prev.price) byCity.set(city, offer);
  }
  return [...byCity.values()].sort((a, b) => a.price - b.price).slice(0, limit);
}

/** 에러 문자열에서 토큰을 지운다(토큰이 URL·메시지에 섞여도 안 새도록). */
export function scrubToken(msg: string, token: string | undefined = process.env.TP_API_TOKEN): string {
  let out = msg;
  if (token) out = out.split(token).join("***");
  return out.slice(0, 120);
}

// ── 상태(health) — 인스턴스 메모리 ──
const state: { lastOkAt: string | null; lastError: string | null } = { lastOkAt: null, lastError: null };

async function apiGet(path: string, params: Record<string, string>): Promise<unknown | null> {
  const token = process.env.TP_API_TOKEN;
  if (!token) return null;
  try {
    const res = await fetch(`${API}/${path}?${new URLSearchParams(params).toString()}`, {
      headers: { "X-Access-Token": token, "Accept-Encoding": "gzip, deflate" },
      signal: AbortSignal.timeout(6000),
      cache: "no-store",
    });
    if (!res.ok) {
      state.lastError = `HTTP ${res.status} ${path}`;
      return null;
    }
    const json = (await res.json()) as { success?: boolean } | null;
    if (!json || json.success === false) {
      state.lastError = `응답 이상 ${path}`;
      return null;
    }
    state.lastOkAt = new Date().toISOString();
    state.lastError = null;
    return json;
  } catch (err) {
    state.lastError = scrubToken(err instanceof Error ? err.message : String(err), token);
    return null;
  }
}

const FAIL_COOLDOWN_MS = 5 * 60 * 1000;
const mem = new Map<string, { at: number; ttl: number; value: unknown }>();

/** 6시간 캐시(메모리 → DB). 음성 결과(null)도 캐시해 호출 수를 묶는다. */
async function cached<T>(key: string, load: () => Promise<{ value: T | null; cacheable: boolean }>): Promise<T | null> {
  const now = Date.now();
  const m = mem.get(key);
  if (m && now - m.at < m.ttl) return m.value as T | null;
  try {
    const r = await pool.query<{ payload: { v: T | null } }>(
      `select payload from place_candidate_cache where cache_key = $1 and created_at > now() - interval '6 hours'`,
      [CACHE_PREFIX + key],
    );
    if (r.rows[0]) {
      mem.set(key, { at: now, ttl: FLIGHT_CACHE_TTL_MS, value: r.rows[0].payload.v });
      return r.rows[0].payload.v;
    }
  } catch {
    /* DB 실패 — 메모리 캐시만으로 진행 */
  }
  const { value, cacheable } = await load();
  if (!cacheable) {
    mem.set(key, { at: now, ttl: FAIL_COOLDOWN_MS, value: null }); // 실패 후 5분은 재호출하지 않는다(API 폭주 방지)
    return value;
  }
  mem.set(key, { at: now, ttl: FLIGHT_CACHE_TTL_MS, value });
  try {
    await pool.query(
      `insert into place_candidate_cache (cache_key, payload, created_at) values ($1, $2::jsonb, now())
       on conflict (cache_key) do update set payload = excluded.payload, created_at = now()`,
      [CACHE_PREFIX + key, JSON.stringify({ v: value })],
    );
  } catch {
    /* 무시 */
  }
  return value;
}

/** 도시 → 왕복 최저가. 코드 표에 없거나 데이터 없음·실패면 null. */
export async function getLowestFare(city: string, dates?: FlightDates | null): Promise<(LowestFare & { originCode: string; originLabel: string; destCode: string }) | null> {
  const c = flightCityFor(city);
  if (!c || !process.env.TP_API_TOKEN) return null;
  const origin = flightOriginFor(c);
  // 날짜를 고르면 (도시+날짜) 키로 같은 6시간 캐시를 쓴다.
  const key = dates ? `${origin.code}-${c.code}-${dates.depart}-${dates.ret ?? "ow"}` : `${origin.code}-${c.code}`;
  const fare = await cached<LowestFare>(key, async () => {
    const json = await apiGet("prices_for_dates", {
      origin: origin.code,
      destination: c.code,
      currency: "krw",
      one_way: dates && !dates.ret ? "true" : "false",
      ...(dates ? { departure_at: dates.depart, ...(dates.ret ? { return_at: dates.ret } : {}) } : {}),
      sorting: "price",
      limit: "10",
      unique: "false",
    });
    if (!json) return { value: null, cacheable: false }; // 실패는 DB 에 캐시하지 않고 5분 쿨다운만 둔다
    return { value: pickLowestFare(json), cacheable: true };
  });
  // 캐시된 값이 이후 만료됐을 수 있다 — 한 번 더 걸러낸다.
  const ok = fare ? parseFare({ price: fare.price, departure_at: fare.departDate, return_at: fare.returnDate, expires_at: fare.expiresAt, transfers: fare.transfers }) : null;
  return fare && ok ? { ...fare, originCode: origin.code, originLabel: origin.label, destCode: c.code } : null;
}

/** 화면에 쓰는 카드 — 가격 + 제휴 링크. */
export async function getFlightCard(city: string, subIdSurface: "course" | "planner" = "course", dates?: FlightDates | null): Promise<FlightCard | null> {
  const f = await getLowestFare(city, dates);
  if (!f) return null;
  const link = buildFlightLink({
    originCode: f.originCode,
    destCode: f.destCode,
    departDate: f.departDate,
    returnDate: f.returnDate,
    aviasalesLink: f.link ? f.link.replace("https://www.aviasales.com/", "") : null,
    subId: `tradule_flight_${subIdSurface}_${city}`,
  });
  const found = f.foundAt ? Date.parse(f.foundAt) : NaN;
  const daysAgo = Number.isFinite(found) ? Math.max(0, Math.floor((Date.now() - found) / 86_400_000)) : null;
  return { city, fromLabel: f.originLabel, price: f.price, departDate: f.departDate, returnDate: f.returnDate, transfers: f.transfers, daysAgo, url: link.url, provider: link.provider, selected: Boolean(dates) };
}

/** 이번 주 항공 특가(출발 인천) — 색인 코스 도시만 최대 6개. */
export async function getSpecialOffers(): Promise<SpecialOffer[]> {
  if (!process.env.TP_API_TOKEN) return [];
  const r = await cached<SpecialOffer[]>(`special:${ORIGIN_INTERNATIONAL.code}`, async () => {
    const json = await apiGet("get_special_offers", { origin: ORIGIN_INTERNATIONAL.code, currency: "krw" });
    if (!json) return { value: null, cacheable: false };
    return { value: pickSpecialOffers(json), cacheable: true };
  });
  return r ?? [];
}

export async function getFlightsHealth(): Promise<{ tokenSet: boolean; lastOkAt: string | null; lastError: string | null; cachedRoutes: number }> {
  let cachedRoutes = 0;
  try {
    const r = await pool.query<{ n: string }>(`select count(*)::text as n from place_candidate_cache where cache_key like $1 and created_at > now() - interval '6 hours'`, [`${CACHE_PREFIX}%`]);
    cachedRoutes = Number(r.rows[0]?.n ?? 0);
  } catch {
    /* 0 */
  }
  return { tokenSet: Boolean(process.env.TP_API_TOKEN), lastOkAt: state.lastOkAt, lastError: state.lastError ? scrubToken(state.lastError) : null, cachedRoutes };
}
