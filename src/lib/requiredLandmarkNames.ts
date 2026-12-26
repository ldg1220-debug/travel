/**
 * 지역별 꼭 들어가야 하는 대표 명소 이름 사전 — 서버(앵커 선정)와 대표 장소 표기(홈 카드·제목·meta)가 함께 쓴다(클라이언트 안전: 의존성 없음).
 * 작업지시서 2026-10-28 §1⑦ (경주) · 2026-10-29 §2② (제주·부산) · 2026-11-25 (타이베이 — 해외 색인 코스 첫 사전 · 세부 · 다낭 · 도쿄 · 방콕 · 하노이 · 후쿠오카 · 홍콩 · 오사카).
 */
export const REQUIRED_LANDMARK_NAMES: Readonly<Record<string, readonly string[]>> = {
  경주: ["불국사", "석굴암", "첨성대", "대릉원", "동궁과 월지", "월정교"], // 월정교 = 작업지시서 2026-10-30 §2② — 첨성대·대릉원·동궁과 월지와 같은 시내 권역 날로 묶는다
  // 작업지시서 2026-10-29 §2② — 국내 색인 코스(제주·부산)도 같은 방식
  제주: ["성산일출봉", "우도", "섭지코지", "협재해수욕장", "천지연폭포", "만장굴", "오설록 티뮤지엄", "용두암"],
  부산: ["해운대해수욕장", "광안리해수욕장", "감천문화마을", "자갈치시장", "해동용궁사", "태종대", "흰여울문화마을", "송도해상케이블카"],
  // 작업지시서 2026-11-25 — 해외 색인 코스도 사전 사용(타이베이만)
  타이베이: ["타이베이 101", "국립고궁박물원", "중정기념당", "스린 야시장", "용산사"],
  // 작업지시서 2026-11-25 (세부) — 시내 3곳(산토니뇨 성당·마젤란 십자가·산 페드로 요새)은 서로 도보권이라 해외 군집(8km)으로 같은 날로 묶인다
  세부: ["산토니뇨 성당", "마젤란 십자가", "산 페드로 요새", "탑스 언덕 전망대", "도교 사원"],
  // 작업지시서 2026-11-25 (다낭) — 바나힐은 시내에서 멀고 종일 일정이라 넣지 않는다. 오행산 = Marble Mountains(마블마운틴과 같은 장소)
  다낭: ["미케 해변", "린응사", "다낭 대성당", "오행산", "한시장", "드래곤 브리지"],
  // 작업지시서 2026-11-25 (도쿄) — 도쿄부청사 유적 같은 작은 표지석이 대표로 나오지 않게
  도쿄: ["센소지", "메이지 신궁", "시부야 스크램블 교차로", "도쿄 스카이트리", "신주쿠 교엔", "우에노 공원"],
  // 작업지시서 2026-11-25 (방콕) — 프라 쑤멘 요새가 대표로 나오지 않게. 왓 포·왓 아룬은 "동쪽 입구"·"조망 골목" 같은 부분 이름이 아니라 본 사원이 잡혀야 한다(isNamePartOnly)
  방콕: ["방콕 왕궁", "왓 포", "왓 아룬", "카오산로드", "짜뚜짝 주말시장", "아이콘시암"],
  // 작업지시서 2026-11-26 (하노이) — 바익마 사원 같은 구시가지 안 작은 사원이 대표로 나오지 않게. "문묘(반미에우)"·"36거리(구시가지)"·"탕롱황성(昇龍皇城)" 은 포함 매칭으로 잡힌다. 호수 "입구"·"주차" 는 부분 지점이라 제외
  하노이: ["호안끼엠 호수", "문묘", "호찌민 묘소", "탕롱황성", "36거리", "롯데센터 전망대"],
  // 작업지시서 2026-11-26 (후쿠오카) — 나가하마·스사키 같은 동네 작은 공원이 대표로 나오지 않게. "나카스 포장마차" 는 "나카스 포장마차 거리" 도 포함 매칭. "후쿠오카 성 조견로" 같은 부분 지점은 사전 이름을 포함하지 않아 제외
  후쿠오카: ["오호리 공원", "캐널시티 하카타", "구시다 신사", "다자이후 텐만구", "후쿠오카 타워", "나카스 포장마차"],
  // 작업지시서 2026-11-26 (홍콩) — SKY100 이 전망대 대표로 나오지 않게 빅토리아 피크를 먼저. "피크 트램 정류장"·"OO 입구"·"주차장"·"매표소" 같은 부분 지점은 사전 이름을 포함하지 않거나 isNamePartOnly 로 제외
  홍콩: ["빅토리아 피크", "스타의 거리", "스타페리", "만모 사원", "템플스트리트 야시장", "빅토리아 하버"],
  // 작업지시서 2026-11-26 (오사카) — 신사이바시·구로몬 시장·우메다 스카이 빌딩이 빠지지 않게, 대표 1번은 오사카 성. "쓰텐카쿠" 는 "쓰텐카쿠 전망대" 도 포함 매칭. "OO 역"·"OO 입구"·"주차장"·"매표소"·"OO 정류장" 은 사전 이름을 포함하지 않거나 isNamePartOnly 로 제외
  오사카: ["오사카 성", "도톤보리", "신사이바시", "구로몬 시장", "우메다 스카이 빌딩", "쓰텐카쿠"],
  // 작업지시서 2026-12-26 (삿포로) — 오도리 공원·스스키노가 빠지고 시내에서 먼 시라이토 폭포가 들어가던 문제. 대표 1번은 오도리 공원. "오도리 공원 OO 입구/역" 같은 부분 지점은 isNamePartOnly 규칙으로 제외
  삿포로: ["오도리 공원", "삿포로 TV 타워", "삿포로 시계탑", "스스키노", "니조 시장", "삿포로 맥주 박물관"],
};

const compactLandmark = (s: string) => s.toLowerCase().replace(/\s+/g, "");
/** 사전 이름 뒤·앞에 입구·조망 같은 부분 지점 표현이 붙은 이름("왓 포 동쪽 입구", "왓아룬 조망 골목") — 본 장소가 아니다. */
const PART_ONLY_SUFFIX = /입구|출구|조망|골목|\bgate\b|\bentrance\b|주차|매표|정류장|정거장|^역(?!사)/i;

/** 이름 자체가 입구·출구·조망·골목 같은 부분 지점 표현을 담고 있으면 true — 입장권 링크 제외 판정(ticketAffiliate)에 쓴다. */
export function isPartOnlyName(name: string): boolean {
  return PART_ONLY_SUFFIX.test(compactLandmark(name));
}

/**
 * 작업지시서 2026-12-05 — 이름이 사전 명소(또는 별칭)를 포함하되 입구·조망 골목 같은 부분 지점 표현이 붙은 이름이면 true.
 * ("왓아룬 조망 골목(골목뷰)" ↔ "왓 아룬"). 본 장소(matchesLandmarkName)와 정확히 반대 쪽 판정이다.
 */
export function isPartOfLandmark(name: string, dictName: string): boolean {
  const c = compactLandmark(name);
  return [dictName, ...(LANDMARK_ALIASES[dictName] ?? [])].some((n) => {
    const d = compactLandmark(n);
    return c.includes(d) && PART_ONLY_SUFFIX.test(c.replace(d, ""));
  });
}

/** 이름이 사전 이름을 포함하되(공백·대소문자 무시) 입구·조망 골목 같은 부분 지점이 아니면 true. */
export function matchesLandmarkName(name: string, dictName: string): boolean {
  return matchesLandmarkNameDirect(name, dictName) || (LANDMARK_ALIASES[dictName] ?? []).some((a) => matchesLandmarkNameDirect(name, a));
}

/** 별칭을 보지 않는 순수 포함 비교. */
function matchesLandmarkNameDirect(name: string, dictName: string): boolean {
  const c = compactLandmark(name);
  const d = compactLandmark(dictName);
  if (!c.includes(d)) return false;
  return !PART_ONLY_SUFFIX.test(c.replace(d, ""));
}

/**
 * 작업지시서 2026-12-02 (같은 장소 두 번) — 같은 곳을 다른 이름으로 부르는 별칭 사전. 키 = 대표 이름(남기는 쪽).
 * 별칭 쌍이 한 코스(날짜 무관)에 둘 다 있으면 대표 이름 1곳만 남긴다.
 */
export const LANDMARK_ALIASES: Readonly<Record<string, readonly string[]>> = {
  오행산: ["다낭 오행산", "마블마운틴", "마블 마운틴", "Marble Mountains", "Ngu Hanh Son", "Ngũ Hành Sơn"],
  // 작업지시서 2026-12-05 — 홍콩 사전 "만모 사원" 의 Google 표기 차이. 대표 이름이 사전 이름일 때만 별칭이 쓰이므로(사전 지역 안) 다른 지역 사당에는 걸리지 않는다.
  "만모 사원": ["문무묘", "만모묘", "만모 템플", "Man Mo Temple", "文武廟"],
  // 작업지시서 2026-12-09 — 오사카 대표 명소의 Google 표기 차이(쓰텐카쿠 = 츠텐카쿠·통천각, 신사이바시 = 신사이바시스지 상점가). 같은 이름 묶음이라 한 코스에 둘 다 있으면 1곳만 남는다.
  쓰텐카쿠: ["츠텐카쿠", "통천각", "Tsutenkaku", "通天閣"],
  신사이바시: ["신사이바시스지", "신사이바시 상점가", "心斎橋筋"],
  // 작업지시서 2026-12-20 — 다낭·방콕·하노이 사전 명소의 Google 표기 차이(영문·별칭·접미사). "시부야 스크램블 스퀘어"(빌딩)는 다른 장소라 넣지 않는다.
  "미케 해변": ["My Khe Beach", "미케비치"],
  "다낭 대성당": ["핑크성당", "Da Nang Cathedral"],
  "드래곤 브리지": ["Dragon Bridge", "용다리"],
  카오산로드: ["Khaosan Road", "Khao San Road", "카오산 로드"],
  "호안끼엠 호수": ["호안끼엠 호", "Hoan Kiem Lake"],
  // 작업지시서 2026-12-26 — 도쿄 시부야 교차로의 Google 영문 표기. "시부야 스크램블 스퀘어"(빌딩)·"스타벅스 시부야 츠타야점"은 매칭되면 안 된다.
  // 작업지시서 2026-12-26 (삿포로) — Google 표기 차이(삿포로시 시계탑·영문·일문)
  "삿포로 시계탑": ["삿포로시 시계탑", "Sapporo Clock Tower", "札幌市時計台"],
  "오도리 공원": ["Odori Park", "大通公園"],
  스스키노: ["Susukino", "すすきの"],
  "시부야 스크램블 교차로": ["Shibuya Scramble Crossing", "시부야 교차로", "渋谷スクランブル交差点"],
};

/**
 * 단지형 대표 명소 — 반경(km) 안의 명소형 스팟(식당·카페·술집·숙소 제외)은 같은 단지 안 건물로 보고 뺀다.
 * 사전에 적힌 단지만 적용한다(일반 거리 규칙으로 넓히지 않는다).
 */
export const LANDMARK_COMPLEXES: readonly { names: readonly string[]; radiusKm: number }[] = [
  { names: ["방콕 왕궁", "Grand Palace"], radiusKm: 0.25 },
];

/** 별칭 사전에서 이 이름의 대표 이름(없으면 null). */
export function aliasCanonical(name: string): string | null {
  for (const [canon, names] of Object.entries(LANDMARK_ALIASES)) {
    if (names.some((n) => matchesLandmarkName(name, n))) return canon;
  }
  return null;
}

/** 이름이 별칭 사전의 대표 이름 그 자체("오행산"·"다낭 오행산")이면 true — 별칭 묶음에서 남길 쪽. */
export function isCanonicalAliasName(name: string): boolean {
  const c = name.replace(/\s+/g, "");
  return Object.keys(LANDMARK_ALIASES).some((canon) => c === canon || c === `다낭${canon}`);
}

/** 두 이름이 같은 별칭 묶음(같은 장소의 다른 이름)이면 true. */
export function isSameAliasGroup(a: string, b: string): boolean {
  const ca = aliasCanonical(a);
  return ca != null && ca === aliasCanonical(b);
}

/** 이름이 단지형 대표 명소이면 그 단지, 아니면 null. */
export function complexOf(name: string) {
  return LANDMARK_COMPLEXES.find((c) => c.names.some((n) => matchesLandmarkName(name, n))) ?? null;
}

/**
 * 작업지시서 2026-12-05 — 한글이 없는 이름("Man Mo Temple")이 그 지역 사전 대표 명소(별칭 포함)와 맞으면 사전 한글 이름("만모 사원")을 돌려준다.
 * 한글이 이미 있거나 사전·지역이 없거나 맞는 명소가 없으면 null — 호출부는 원래 이름을 그대로 쓴다.
 */
export function landmarkKoreanName(region: string | undefined, name: string): string | null {
  if (!region || /[\u3131-\u318e\uac00-\ud7a3]/.test(name)) return null;
  return REQUIRED_LANDMARK_NAMES[region]?.find((d) => matchesLandmarkName(name, d)) ?? null;
}
