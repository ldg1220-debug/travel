import { matchesLandmarkName, REQUIRED_LANDMARK_NAMES } from "@/lib/requiredLandmarkNames";
import type { CourseBrief, CourseDays } from "./courseBrief";
import { pool } from "./db";
import { PLACES_LATLNG_TTL_MS } from "./placesRetention";

/**
 * 코스 순서표 — "어느 장소를 며칠째 몇 번째로 가는가"만 담은 기록(#702).
 * 브리프(content-brief)가 저장될 때 같이 남기고, 브리프가 없을 때 명소만으로 화면을 채우는 데 쓴다. 이 모듈은 Google·LLM 을 부르지 않는다.
 *
 * Google 에서 받은 이름·주소·종류는 넣지 않는다. 담는 것은 place_id, 좌표(30일, placesRetention 이 지운다), 우리가 정한 일차·순서·칸 종류,
 * 그리고 우리가 직접 쓴 명소 사전의 이름뿐이다. 국내 Kakao 장소는 place_id 가 없으므로 좌표도 넣지 않는다.
 */
export type SkeletonSlot = "place" | "meal" | "cafe";

export interface CourseSkeletonStop {
  day: number;
  order: number;
  slot: SkeletonSlot;
  placeId?: string;
  lat?: number;
  lng?: number;
  /** 우리 명소 사전의 이름. 사전에 없는 곳이면 없음. */
  landmark?: string;
}

export interface CourseSkeleton {
  region: string;
  days: CourseDays;
  stops: CourseSkeletonStop[];
}

/** 화면 전용 명소 — REQUIRED_LANDMARK_NAMES 에 넣으면 코스를 만들 때 이름 검색(Google)이 늘어나므로 따로 둔다. */
const DISPLAY_ONLY_LANDMARKS: Readonly<Record<string, readonly string[]>> = {
  삿포로: ["오도리 공원", "삿포로 시계탑", "삿포로 맥주 박물관", "모이와야마 전망대", "홋카이도 신궁", "니조 시장"],
};

function landmarksOf(region: string): readonly string[] {
  return REQUIRED_LANDMARK_NAMES[region] ?? DISPLAY_ONLY_LANDMARKS[region] ?? [];
}

function slotOf(category: string): SkeletonSlot {
  if (/카페/.test(category)) return "cafe";
  return /음식|식당|맛집/.test(category) ? "meal" : "place";
}

export function buildCourseSkeleton(brief: Pick<CourseBrief, "region" | "days" | "spots">): CourseSkeleton {
  const names = landmarksOf(brief.region);
  return {
    region: brief.region,
    days: brief.days,
    stops: brief.spots.map((s) => {
      const slot = slotOf(s.category);
      const landmark = slot === "place" ? names.find((n) => matchesLandmarkName(s.name, n)) : undefined;
      return {
        day: s.day,
        order: s.order,
        slot,
        ...(s.placeId ? { placeId: s.placeId, lat: s.lat, lng: s.lng } : {}),
        ...(landmark ? { landmark } : {}),
      };
    }),
  };
}

/** 브리프 키(content-brief:{scope}:{지역}:{일수}:v{버전}) → 순서표 키. 버전이 올라도 남아 있어야 하므로 버전은 뺀다. */
export function courseSkeletonKey(briefKey: string): string {
  return briefKey.replace(/^content-brief:/, "course-skeleton:").replace(/:v\d+$/, "");
}

/** 순서표를 남긴다. 실패해도 코스 저장에는 영향이 없다. */
export async function writeCourseSkeleton(briefKey: string, brief: Pick<CourseBrief, "region" | "days" | "spots">): Promise<void> {
  try {
    await pool.query(
      `insert into place_candidate_cache (cache_key, payload) values ($1, $2)
       on conflict (cache_key) do update set payload = excluded.payload, created_at = now()`,
      [courseSkeletonKey(briefKey), JSON.stringify(buildCourseSkeleton(brief))],
    );
  } catch (err) {
    console.error("[courseSkeleton] write failed:", err);
  }
}

/** 30일 안에 남긴 순서표. 없거나 읽기에 실패하면 null. */
export async function readCourseSkeleton(briefKey: string): Promise<CourseSkeleton | null> {
  try {
    const r = await pool.query<{ payload: CourseSkeleton }>(
      `select payload from place_candidate_cache where cache_key = $1 and created_at > now() - ($2 || ' milliseconds')::interval`,
      [courseSkeletonKey(briefKey), String(PLACES_LATLNG_TTL_MS)],
    );
    const payload = r.rows[0]?.payload;
    return Array.isArray(payload?.stops) ? payload : null;
  } catch (err) {
    console.error("[courseSkeleton] read failed:", err);
    return null;
  }
}

export type LandmarkOutline = { kind: "days"; groups: { day: number; names: string[] }[] } | { kind: "list"; names: string[] };

/**
 * 코스 본문이 없을 때 보여 줄 명소. 순서표의 모든 날에 명소가 있으면 일차별로, 아니면 사전 목록으로(빠진 날이 있는 일정표는 보여 주지 않는다).
 * 보여 줄 명소가 없는 지역은 null.
 */
export function landmarkOutline(region: string, days: number, skeleton: CourseSkeleton | null): LandmarkOutline | null {
  const groups = Array.from({ length: days }, (_, i) => ({
    day: i + 1,
    names: [...new Set((skeleton?.stops ?? []).filter((s) => s.day === i + 1 && s.landmark).sort((a, b) => a.order - b.order).map((s) => s.landmark as string))],
  }));
  if (groups.length > 0 && groups.every((g) => g.names.length > 0)) return { kind: "days", groups };
  const names = [...landmarksOf(region)];
  return names.length > 0 ? { kind: "list", names } : null;
}
