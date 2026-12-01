import { styleForRegion } from "@/lib/discoverData";
import type { CourseTheme } from "@/lib/api";

// AI 코스 만들기 화면의 테마 칩 — CourseClient 와 테스트가 같이 쓴다. 골프(golf)는 칩이 없다(API theme=golf 로만 측정).
// `onlyResort` — 휴양형 지역(styleForRegion === "resort")에서만 칩을 보인다. 서버 슬롯은 그대로(courseBrief 가 쓰던 resort 테마).
export const AI_THEMES: { key: CourseTheme; emoji: string; label: string; onlyResort?: boolean }[] = [
  { key: "balanced", emoji: "🧭", label: "밸런스" },
  { key: "foodie", emoji: "🍽️", label: "미식" },
  { key: "healing", emoji: "🌿", label: "힐링·감성" },
  { key: "culture", emoji: "🏛️", label: "역사·문화" },
  { key: "active", emoji: "🎢", label: "액티비티" },
  { key: "themepark", emoji: "🎡", label: "테마파크" },
  { key: "hocance", emoji: "🛎️", label: "호캉스" },
  { key: "resort", emoji: "🏝️", label: "휴양", onlyResort: true },
];

/** 이 도시에서 화면에 보일 테마 칩 — 휴양 칩은 휴양형 지역에서만. */
export function visibleAiThemes(city: string): typeof AI_THEMES {
  const resort = city ? styleForRegion(city) === "resort" : false;
  return AI_THEMES.filter((t) => !t.onlyResort || resort);
}

