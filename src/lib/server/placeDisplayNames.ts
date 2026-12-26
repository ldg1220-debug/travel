import { pool } from "./db";
import { fixKoreanName, formatKoreanDisplay, knownKoreanName, needsKoreanName, stripNameTail } from "@/lib/placeDisplayName";
import { landmarkKoreanName } from "@/lib/requiredLandmarkNames";
import { isLiveGooglePlaceId } from "./courseBrief";
import type { CourseBriefSpot } from "./courseBrief";
import { after } from "next/server";
import { isTimeoutError, readAnthropicError, recordLlmResult, type LlmCallResult } from "./llmStats";
import { loadBlockedToday, recordDisplayNameBlocks, recordDisplayNameCounts, recordDisplayNameFailedDetail, recordDisplayNameRecent, type DisplayNameMissItem, type DisplayNameReason } from "./displayNameStats";

/**
 * 장소 표시 이름 — 작업지시서 2026-11-22 "첫 화면 장소 이름" ①②.
 * 코스 캐시(최종 브리프)는 건드리지 않고(COURSE_ALGO_VERSION 불변) 화면에 내보내기 직전에 이름만 바꾼다.
 *  ② " - " 뒤 설명 꼬리를 자른다(원문은 originalName).
 *  ① 한글이 없는 이름은 place_id 기준 한글 표기를 한 번만 만들어 place_display_names 에 저장·재사용하고 "한글 (원문)" 으로 병기한다.
 * 한글 표기 생성은 LLM_API_KEY 가 있을 때만, 한 번에 한 묶음만 호출한다. 실패하면 저장하지 않고 원문을 그대로 쓴다(거절은 같은 날 재호출 없음, 실패는 1시간 뒤·하루 3번까지).
 */

const MODEL = "claude-haiku-4-5-20251001";
const MAX_PER_CALL = 40;
const TIMEOUT_MS = 8000;

interface NameItem {
  placeId: string;
  name: string;
}

async function loadSaved(placeIds: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (placeIds.length === 0) return out;
  try {
    const r = await pool.query<{ place_id: string; name_ko: string }>(`select place_id, name_ko from place_display_names where place_id = any($1::text[])`, [placeIds]);
    for (const row of r.rows) out.set(row.place_id, row.name_ko);
  } catch (err) {
    console.error("[placeDisplayNames] load failed:", err);
  }
  return out;
}

export interface TransliterateResult {
  made: Map<string, string>;
  /** 모델이 답했지만 한글 없는 값을 돌려줬거나(원문 그대로 등) 항목을 빠뜨린 placeId. */
  rejected: string[];
  /** 호출 실패(HTTP 오류·시간초과·응답 해석 실패)로 결과를 못 받은 placeId. */
  failed: string[];
  /** failed 의 하위 사유: http:{status} · timeout · parse · network(그 밖의 네트워크 오류). failed 가 비면 없음. */
  failDetail?: string;
  /** 이번 호출의 결과(health llm 칸 집계용). 호출을 안 했으면 없음. */
  llmResult?: LlmCallResult;
}

export async function transliterate(items: NameItem[]): Promise<TransliterateResult> {
  const made = new Map<string, string>();
  if (!process.env.LLM_API_KEY || items.length === 0) return { made, rejected: [], failed: [] };
  const batch = items.slice(0, MAX_PER_CALL);
  const failAll = (failDetail: string, llmResult?: LlmCallResult): TransliterateResult => ({ made, rejected: [], failed: batch.map((b) => b.placeId), failDetail, llmResult: llmResult ?? { kind: failDetail === "timeout" ? "timeout" : "other" } });
  const prompt = `해외 장소 이름을 한국 여행자가 읽는 한글 표기로 바꾸세요. 한국에서 통용되는 이름이 있으면 그걸 쓰고(예: 五四广场 → 5·4광장, Hoang's Restaurant → 호앙스 레스토랑), 없으면 발음대로 적습니다. 상호·브랜드·카페·상점가 이름도 반드시 한글로 음차하세요(예: Bacha Coffee Taipei 101 → 바샤 커피 타이베이 101, Dream Beans Coffee Roastery → 드림 빈스 커피 로스터리). 영문을 그대로 돌려주면 안 됩니다. 설명·번역 덧붙임 없이 이름만, 원문 괄호 병기는 하지 마세요.
반드시 아래 형식의 JSON만 출력하세요: {"names":[{"i":0,"ko":"…"}]}

${batch.map((b, i) => `${i}: ${b.name}`).join("\n")}`;
  try {
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { "content-type": "application/json", "x-api-key": process.env.LLM_API_KEY, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({ model: MODEL, max_tokens: 2048, messages: [{ role: "user", content: prompt }] }),
    });
    if (!res.ok) {
      // 오류 본문의 type·message 앞 120자만 읽는다(키·요청 본문은 읽지도 남기지도 않는다).
      const info = await readAnthropicError(res);
      console.error(`[placeDisplayNames] anthropic ${info.status} ${info.type}`);
      return failAll(`http:${info.status}:${info.type}`, { kind: "http", ...info });
    }
    let parsed: { names?: { i?: unknown; ko?: unknown }[] };
    try {
      const data = (await res.json()) as { content?: { text?: string }[] };
      const text = data?.content?.[0]?.text ?? "";
      const start = text.indexOf("{");
      const end = text.lastIndexOf("}");
      if (start < 0 || end < start) return failAll("parse");
      parsed = JSON.parse(text.slice(start, end + 1));
    } catch (err) {
      // 본문을 읽다 시간초과가 난 경우는 timeout, 그 밖의 해석 오류는 parse.
      console.error("[placeDisplayNames] parse failed:", err);
      return failAll(isTimeoutError(err) ? "timeout" : "parse");
    }
    for (const n of parsed.names ?? []) {
      if (typeof n.i !== "number" || typeof n.ko !== "string") continue;
      const item = batch[n.i];
      const ko = n.ko.trim();
      // 한글이 실제로 들어 있는 결과만 받는다(모델이 원문을 그대로 돌려주면 저장하지 않는다).
      if (item && ko.length > 0 && ko.length <= 80 && !needsKoreanName(ko)) made.set(item.placeId, ko);
    }
    return { made, rejected: batch.filter((b) => !made.has(b.placeId)).map((b) => b.placeId), failed: [], llmResult: { kind: "ok" } };
  } catch (err) {
    console.error("[placeDisplayNames] transliterate failed:", err);
    return failAll(isTimeoutError(err) ? "timeout" : "network");
  }
}

/**
 * place_id → 한글 표기. 저장분은 재사용하고, 없는 것만 한 번에 만들어 저장한다.
 * 확인 표기 사전(knownKoreanName)에 있는 이름은 호출하지 않는다(displaySpot 이 사전 값을 쓴다).
 * 오늘(KST) 이미 거절된 placeId 는 다시 부르지 않고, 호출 실패는 1시간 쉬었다가 하루 최대 3번까지만 다시 부른다(그동안 원문 그대로). 사유별 건수·못 만든 이름은 /api/health 용으로 센다.
 */
export async function resolveKoreanNames(items: NameItem[]): Promise<Map<string, string>> {
  const unique = new Map<string, NameItem>();
  const notLive = new Map<string, NameItem>();
  for (const it of items) {
    if (!needsKoreanName(it.name) || knownKoreanName(it.name)) continue;
    if (isLiveGooglePlaceId(it.placeId)) unique.set(it.placeId, it);
    else notLive.set(`${it.placeId}|${it.name}`, it);
  }
  const saved = await loadSaved([...unique.keys()]);
  const missing = [...unique.values()].filter((it) => !saved.has(it.placeId));
  const counts: Partial<Record<DisplayNameReason, number>> = { reused: saved.size, notLive: notLive.size };
  const misses: DisplayNameMissItem[] = [...notLive.values()].map((it) => ({ placeId: it.placeId, name: it.name, reason: "notLive" as const }));
  let failedDetailCount: { detail?: string; n: number } = { n: 0 };
  let llmResult: LlmCallResult | undefined;
  if (missing.length > 0) {
    const blocked = await loadBlockedToday(missing.map((m) => m.placeId));
    const callable = missing.filter((m) => !blocked.has(m.placeId));
    if (callable.length > 0) {
      const { made, rejected, failed, failDetail, llmResult: result } = await transliterate(callable);
      llmResult = result;
      for (const [placeId, ko] of made) {
        saved.set(placeId, ko);
        await pool.query(`insert into place_display_names (place_id, name_ko) values ($1, $2) on conflict (place_id) do nothing`, [placeId, ko]).catch((err) => console.error("[placeDisplayNames] save failed:", err));
      }
      const nameOf = (id: string) => unique.get(id)?.name ?? "";
      counts.saved = made.size;
      counts.rejected = rejected.length;
      counts.failed = failed.length;
      misses.push(...rejected.map((id) => ({ placeId: id, name: nameOf(id), reason: "rejected" as const })), ...failed.map((id) => ({ placeId: id, name: nameOf(id), reason: "failed" as const, detail: failDetail })));
      failedDetailCount = { detail: failDetail, n: failed.length };
    }
  }
  // 차단 행은 다음 요청이 바로 읽어야 하므로 응답 전에 쓴다(못 만든 게 있을 때만 — 보통 0회).
  await recordDisplayNameBlocks(misses);
  // 집계(건수·최근 목록)는 응답 뒤로 미룬다. 두 함수 모두 실패를 삼키므로 화면을 막지 않는다.
  const stats = async () => {
    await Promise.all([recordDisplayNameCounts(counts), recordDisplayNameFailedDetail(failedDetailCount.detail, failedDetailCount.n), recordDisplayNameRecent(misses), llmResult ? recordLlmResult("displayNames", llmResult) : Promise.resolve()]);
  };
  try {
    after(stats);
  } catch {
    await stats(); // 요청 스코프 밖(테스트·크론 등) — 지금처럼 바로 실행
  }
  return saved;
}

/** 저장된 음역을 찾아볼 이름인가 — 확인 표기 사전에 있으면 사전이 우선이라 찾지 않는다(resolveKoreanNames 와 같은 기준, 2026-12-22 #776). */
function needsSavedName(name: string): boolean {
  const stripped = stripNameTail(name);
  return needsKoreanName(stripped) && !knownKoreanName(stripped);
}

/** 이름만 바꾼 스팟 사본 — 바뀌면 원문을 originalName 에 둔다(이미 있으면 유지). 한글 표기(ko)가 없으면 꼬리 정리만. */
export function displaySpot<S extends Pick<CourseBriefSpot, "name" | "originalName">>(spot: S, ko: string | undefined, region?: string): S {
  const stripped = stripNameTail(spot.name);
  // 사전 대표 명소가 한글 없는 이름의 장소("Man Mo Temple")로 잡혔으면 사전 한글 이름을 쓴다(placeId·좌표는 그대로, 2026-12-05).
  // 저장분·원어명이 없으면 확인 표기 사전(공식·통용 이름이 분명한 곳만)으로.
  const formatted = fixKoreanName(formatKoreanDisplay(ko ?? knownKoreanName(stripped), stripped));
  const name = landmarkKoreanName(region, formatted) ?? formatted;
  if (name === spot.name) return spot;
  return { ...spot, name, originalName: spot.originalName ?? spot.name };
}

/** 코스 브리프의 스팟 이름을 표시용으로 바꾼다(캐시 원본은 그대로). */
export async function applyDisplayNames<T extends { spots: CourseBriefSpot[]; region?: string }>(brief: T): Promise<T> {
  const items = brief.spots.map((s) => ({ placeId: s.placeId ?? "", name: stripNameTail(s.name) }));
  const ko = await resolveKoreanNames(items);
  return { ...brief, spots: brief.spots.map((s) => displaySpot(s, s.placeId ? ko.get(s.placeId) : undefined, brief.region)) };
}

/**
 * 생성 없이 읽기만 하는 표시 이름 — 저장된 한글 표기(place_display_names)가 있으면 병기하고, 없으면 꼬리 정리만 한다.
 * LLM·Google 호출과 저장(insert)이 없다(작업지시서 2026-11-28 course-open 표시 이름).
 */
export async function applyDisplayNamesReadOnly<T extends { spots: CourseBriefSpot[]; region?: string }>(brief: T): Promise<T> {
  const ids = [...new Set(brief.spots.filter((s) => s.placeId && isLiveGooglePlaceId(s.placeId) && needsSavedName(s.name)).map((s) => s.placeId as string))];
  const saved = await loadSaved(ids);
  return { ...brief, spots: brief.spots.map((s) => displaySpot(s, s.placeId ? saved.get(s.placeId) : undefined, brief.region)) };
}

/**
 * 지시서 2026-12-20 #751 — TTL 지난 저장본(stale)으로 코스 페이지를 보여줄 때도 표시 이름을 정리한다.
 * 읽기 전용(applyDisplayNamesReadOnly: LLM·Google 호출·저장 없음)이고, 저장분 조회가 실패해도
 * 꼬리 정리·확인 표기 사전·대표 명소 사전("Dragon Bridge" → "드래곤 브리지")은 그대로 적용한다.
 */
export async function applyDisplayNamesStale<T extends { spots: CourseBriefSpot[]; region?: string }>(brief: T): Promise<T> {
  try {
    return await applyDisplayNamesReadOnly(brief);
  } catch {
    return { ...brief, spots: brief.spots.map((s) => displaySpot(s, undefined, brief.region)) };
  }
}

/**
 * 실시간 코스(AI 코스 만들기) 응답의 장소 이름 정리 — 작업지시서 2026-12-01 §1-5. 홈 인기 코스와 같은 규칙(꼬리 정리 + 저장된 한글 표기 병기)이되
 * 읽기만 한다: 저장분(place_display_names)이 없으면 꼬리 정리만 하고, LLM·Google 호출·저장(insert)은 없다. 바뀐 이름은 원문을 originalName 에 둔다.
 */
export async function applyDisplayNamesToStops<T extends { name: string; placeId?: string; originalName?: string; nativeName?: string }>(stops: T[]): Promise<T[]> {
  const ids = [...new Set(stops.filter((s) => s.placeId && isLiveGooglePlaceId(s.placeId) && needsSavedName(s.name)).map((s) => s.placeId as string))];
  const saved = await loadSaved(ids);
  // 저장분이 없으면 이미 받은 원어명·확인된 표기 사전으로 — 둘 다 없으면 원문 유지.
  return stops.map((s) => displaySpot(s, (s.placeId ? saved.get(s.placeId) : undefined) ?? knownKoreanName(stripNameTail(s.name), s.nativeName)));
}
