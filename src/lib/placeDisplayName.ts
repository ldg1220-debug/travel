/**
 * 장소 표시 이름 순수 로직 — 작업지시서 2026-11-22 "첫 화면 장소 이름".
 * 서버/클라이언트 어디서든 쓸 수 있게 DB·네트워크를 import 하지 않는다. 한글 표기 생성·저장은 lib/server/placeDisplayNames.ts.
 */

/** 한글(완성형·자모)이 한 글자라도 있는가. */
export function hasHangul(name: string): boolean {
  return /[ᄀ-ᇿ㄰-㆏가-힣]/.test(name);
}

/**
 * 상호명 꼬리 정리 — 이름의 " - " 뒤 설명("- Island Hopping in Mactan Cebu"·"- Vietnamese Restaurant & Vegan Food"·"- Shibuya")을 자른다.
 * 앞부분이 2글자 미만이면 원래 이름을 둔다. 붙은 하이픈("Coca-Cola")·공백 없는 대시는 건드리지 않는다.
 */
export function stripNameTail(name: string): string {
  const cleaned = stripDomesticTail(stripDashTail(stripLatinTail(stripCjkTail(stripCjkHead(stripForeignParen(stripNameSeparator(name)))))));
  return fixKoreanName(cleaned);
}

/** 최종 표시 이름에도 대는 바로잡기 — 저장된 한글 표기(ko)가 잘못 굳은 음역일 때(지시서 2026-12-27). 정확히 일치할 때만 바꾼다. */
export function fixKoreanName(name: string): string {
  return KOREAN_NAME_FIXES[name] ?? name;
}

/**
 * 잘못 굳은 한글 음역 바로잡기 — 지시서 2026-12-21. 정리를 마친 이름이 정확히 일치할 때만 바꾼다(표시 전용, 원문은 originalName 에 남는다).
 * "퍼 삭 하노이" 는 Google 한국어 이름인데 Phố Sách(책 거리)를 쌀국수(퍼)로 읽은 음역이다.
 * "코렌 비비큐 바 명단" 은 Google 한국어 이름("Korean BBQ Bar Myeongdan")의 글자대로 음역 — 지시서 2026-12-27, 실제 상호는 "명단 바베큐바".
 */
const KOREAN_NAME_FIXES: Record<string, string> = {
  "퍼 삭 하노이": "하노이 책거리",
  "코렌 비비큐 바 명단": "명단 바베큐바",
};

function stripDashTail(sepped: string): string {
  const idx = sepped.search(/\s[-–—]\s/);
  if (idx < 0) return sepped;
  const head = sepped.slice(0, idx).trim();
  return head.length >= 2 ? head : sepped;
}

/** 국내 지점 표기에 쓰이는 지역·지명(코스 지역명 + 대표 지명). 이 이름 + "본점·지점·점" 으로 끝나는 꼬리만 지점으로 본다. */
const DOMESTIC_PLACES = [
  "서울", "부산", "제주", "경주", "강릉", "속초", "여수", "전주", "대구", "인천", "대전", "광주", "울산", "수원", "춘천", "통영", "거제", "남해", "포항", "목포", "순천", "안동", "양양", "평창", "가평", "고성", "삼척", "태안", "군산", "담양", "보령", "경남", "경북", "전남", "전북", "충남", "충북", "강원", "경기",
  "성산", "서귀포", "애월", "저지", "한림", "협재", "중문", "함덕", "표선", "조천", "구좌", "대정", "안덕", "남원", "한경", "고산", "월정", "세화", "김녕", "우도", "노형", "연동", "이도", "화북", "삼양", "용담",
  "해운대", "기장", "광안리", "광안", "서면", "남포", "송정", "센텀", "동래", "영도", "송도", "다대포", "부산진", "수영", "사상", "민락",
  "황리단길", "보문", "불국사", "교동", "황남",
].sort((a, b) => b.length - a.length);
const PLACE_ALT = DOMESTIC_PLACES.join("|");
const SPACED_BRANCH = new RegExp(`^(?:${PLACE_ALT})+(?:본점|지점|점)$`);
const GLUED_BRANCH = new RegExp(`^(?:${PLACE_ALT})+[가-힣0-9]{0,6}점$`);

/**
 * 국내(카카오) 이름 꼬리 정리 — 작업지시서 2026-12-02. 표시 전용(같은 체인 판정·placeId 는 따로).
 *  1) 2어절 이상이고 마지막 어절이 "{지명}(본점|지점|점)" 이면 뗀다("꼬막한상 기장본점"→"꼬막한상", "더애월 저지점"→"더애월"). 지명이 이어진 어절도 뗀다("느린마을양조장 부산광안리점"→"느린마을양조장").
 *  2) 띄어쓰기 없는 이름 끝에 "{지명…}…점" 이 붙으면 그 꼬리를 뗀다("성산을본갈치조림구이제주성산일출봉점"→"성산을본갈치조림구이"). 남는 이름이 2자 미만이면 그대로.
 *  3) 앞에 2자 이상 있는 끝 "관광지" 를 뗀다("쇠소깍관광지"→"쇠소깍").
 * 한 어절 이름("도화당")·지명 없는 "…점"("정점"·"전망점")·명소 이름은 그대로.
 */
export function stripDomesticTail(name: string): string {
  if (!hasHangul(name)) return name;
  let out = name.trim();
  const words = out.split(/\s+/);
  if (words.length >= 2) {
    if (SPACED_BRANCH.test(words[words.length - 1])) {
      const head = words.slice(0, -1).join(" ");
      if (head.length >= 2) out = head;
    }
  } else if (out.endsWith("점")) {
    for (let i = 2; i < out.length; i++) {
      if (GLUED_BRANCH.test(out.slice(i))) { out = out.slice(0, i); break; }
    }
  }
  const m = /^(.{2,})관광지$/.exec(out);
  if (m) out = m[1].trim();
  return out.length >= 2 ? out : name;
}

/**
 * 한글 이름 뒤 원어 괄호 병기 정리 — 작업지시서 2026-12-02. 이름에 한글이 있고 끝의 괄호 안에 글자가 있되 한글이 없으면("루포스 커피 (RUFOUS COFFEE)"·"독도(dokdo)"·"인성원 (鄰聖苑)") 괄호를 뗀다.
 * 괄호 안이 한글이면("아룬 사원(왓 아룬)") 유지, 숫자·기호뿐인 괄호도 유지, 뗀 앞부분에 한글이 없거나 2글자 미만이면 원래 이름.
 */
export function stripForeignParen(name: string): string {
  if (!hasHangul(name)) return name;
  const m = TRAILING_PAREN.exec(name);
  if (!m || hasHangul(m[1]) || !/\p{L}/u.test(m[1])) return name;
  const head = name.slice(0, m.index).trim();
  return hasHangul(head) && head.length >= 2 ? head : name;
}

const CJK = String.raw`\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}`;
const CJK_PAREN_TAIL = new RegExp(String.raw`\s*[(（]([^()（）]*[${CJK}][^()（）]*)[)）]\s*$`, "u");
const CJK_SPACE_TAIL = new RegExp(String.raw`\s+[${CJK}].*$`, "u");

/**
 * 한글 이름 뒤 한자·가나 꼬리 정리 — 작업지시서 2026-11-28. 이름에 한글이 있을 때만:
 * 한글 없는 괄호 꼬리 "탕롱황성(昇龍皇城)"·"한국요리 돈키호테 (韓国料理 豚キホーテ)", 공백 뒤 한자·가나로 시작하는 꼬리(영문 포함)를 뗀다.
 * 괄호 안에 한글이 있거나("문묘(반미에우)") 한자·가나가 없으면("독도(dokdo)") 그대로. 결과가 2글자 미만이면 원래 이름.
 */
export function stripCjkTail(name: string): string {
  if (!hasHangul(name)) return name;
  let out = name;
  const m = CJK_PAREN_TAIL.exec(out);
  if (m && !hasHangul(m[1])) out = out.slice(0, m.index);
  out = out.replace(CJK_SPACE_TAIL, "").trim();
  return hasHangul(out) && out.length >= 2 ? out : name;
}

const CJK_HEAD = new RegExp(String.raw`^[${CJK}]+\s+(?=[ᄀ-ᇿ㄰-㆏가-힣])`, "u");

/**
 * 한글 앞 한자·가나 덩어리 떼기 — 지시서 2026-12-21. 이름이 한자·가나 덩어리로 시작하고 공백 뒤에 한글이 이어질 때만
 * ("忠誠號蚵仔煎 충성호 굴전" → "충성호 굴전"). 남는 이름의 한글이 2글자 미만이면, 붙어 있는 이름("鄰聖苑카페")이면 그대로.
 */
export function stripCjkHead(name: string): string {
  const out = name.replace(CJK_HEAD, "").trim();
  if (out === name) return name;
  return (out.match(/[ᄀ-ᇿ㄰-㆏가-힣]/g) ?? []).length >= 2 ? out : name;
}

const LATIN_WORD = /^[\p{Script=Latin}][\p{Script=Latin}\p{M}\p{N}'’&.,-]*$/u;
const REGION_EXTRAS = new Set(["막탄", "막탄섬", "시내", "중심가", "구시가지", "해변"]);
const TRAILING_PAREN = /\s*[(（]([^()（）]*)[)）]\s*$/;

/**
 * 한글 이름 뒤 괄호 없는 라틴 문자 꼬리 정리 — 작업지시서 2026-11-29. 이름에 한글이 있을 때만:
 * 마지막 한글 글자 뒤(공백 또는 ")" 직후)에 한글 없는 라틴 단어가 2개 이상 이어지면 그 꼬리를 뗀다
 * ("세부호핑 더마크크루즈 THE MARK CRUISE" → "세부호핑 더마크크루즈").
 * 안 건드리는 것: "(" 로 시작하는 괄호 병기(꼬리가 "(" 로 시작하므로 매치 안 됨), 앞에 오는 영문("HanCook 한국식당"), 라틴 단어 1개("카페 Onion"), 숫자 붙은 한글("타이베이101 전망대").
 * 꼬리를 뗐을 때만, 끝에 남은 괄호가 지역명·구분점뿐이면("( 세부.막탄)") 그 괄호도 뗀다 — 판단 기준: 괄호 안을 공백·점·쉼표·슬래시·가운뎃점으로 나눈 조각이 전부 지역·업종 일반어(GENERIC_TERMS·REGION_EXTRAS)일 때.
 * 결과에 한글이 없거나 2글자 미만이면 원래 이름.
 */
export function stripLatinTail(name: string): string {
  if (!hasHangul(name)) return name;
  let last = -1;
  for (let i = name.length - 1; i >= 0; i--) {
    if (hasHangul(name[i])) { last = i; break; }
  }
  if (last < 0) return name;
  const rest = name.slice(last + 1);
  const m = /^(\)|）)?(\s*)(\S.*)$/.exec(rest);
  if (!m) return name;
  if (!m[1] && !m[2]) return name; // "한글ABC DEF" 처럼 붙어 있으면 상호의 일부일 수 있다
  const words = m[3].trim().split(/\s+/);
  if (words.length < 2 || !words.every((w) => LATIN_WORD.test(w))) return name;
  let head = name.slice(0, last + 1) + (m[1] ?? "");
  const p = TRAILING_PAREN.exec(head);
  if (p) {
    const parts = p[1].split(/[\s.,·ㆍ/]+/).filter(Boolean);
    if (parts.length > 0 && parts.every((t) => isGenericToken(t) || REGION_EXTRAS.has(t))) head = head.slice(0, p.index);
  }
  head = head.trim();
  return hasHangul(head) && head.length >= 2 ? head : name;
}

/** 검색어로 붙는 업종·지역 일반어(소문자). 이 단어들만으로 된 조각은 상호가 아니다. */
const GENERIC_TERMS = new Set([
  "맛집", "추천", "한식당", "한식", "식당", "레스토랑", "카페", "맛집추천", "현지인", "베스트", "인기", "유명",
  "korean", "bbq", "restaurant", "restaurants", "best", "food", "cafe", "top", "hotel",
  "다낭", "하노이", "호치민", "나트랑", "푸꾸옥", "방콕", "치앙마이", "파타야", "도쿄", "오사카", "교토", "후쿠오카", "삿포로", "오키나와", "제주", "제주도", "서울", "부산", "세부", "보라카이", "마닐라", "싱가포르", "홍콩", "마카오", "타이베이", "대만", "괌", "사이판", "발리", "쿠알라룸푸르", "코타키나발루",
]);

function isGenericToken(t: string): boolean {
  return GENERIC_TERMS.has(t.toLowerCase());
}

/**
 * 구분자로 쓴 소문자 l·대문자 I — 지시서 2026-12-21. 양옆 공백이 있고 뒤 조각이 전부 지역·업종 일반어(GENERIC_TERMS·DOMESTIC_PLACES)일 때만
 * 구분자로 보고 앞 조각만 남긴다("오후의 어부(The Afternoon Fisherman) l 제주도 서귀포"). 그 밖에는 그대로.
 */
function stripLetterSeparator(name: string): string {
  const m = /\s[lI]\s/.exec(name);
  if (!m) return name;
  const head = name.slice(0, m.index).trim();
  const tail = name.slice(m.index + m[0].length).trim();
  if (head.length < 2 || !tail) return name;
  const ok = tail.split(/\s+/).every((t) => isGenericToken(t) || DOMESTIC_PLACES.includes(t));
  return ok ? head : name;
}

/**
 * "ㅣ"·"|"·"｜" 로 검색어를 이어 붙인 이름 정리 — 조각으로 나눠 지역·업종 일반어만인 조각을 버리고 첫 조각을 쓴다(다 버려지면 첫 조각).
 * 고른 조각 끝의 일반어("국제시장 다낭 맛집" → "국제시장")도 뗀다. 결과가 2글자 미만이면 원래 이름. 구분자가 없으면 그대로.
 */
export function stripNameSeparator(name: string): string {
  name = stripLetterSeparator(name);
  if (!/[ㅣ|｜]/.test(name)) return name;
  const pieces = name.split(/[ㅣ|｜]/).map((p) => p.trim()).filter(Boolean);
  if (pieces.length === 0) return name;
  const kept = pieces.filter((p) => !p.split(/\s+/).every(isGenericToken));
  const chosen = kept[0] ?? pieces[0];
  const tokens = stripLetterSeparator(chosen).split(/\s+/);
  while (tokens.length > 1 && isGenericToken(tokens[tokens.length - 1])) tokens.pop();
  const result = tokens.join(" ").trim();
  return result.length >= 2 ? result : name;
}

/** 표시 이름 — 한글 표기가 있으면 한글만(원문 병기 없음, 원문은 originalName 에 보존). 한글 표기가 2글자 미만이거나 비면 원문. */
export function formatKoreanDisplay(ko: string | undefined | null, original: string): string {
  const k = (ko ?? "").trim();
  if (k.length < 2) return original;
  return k;
}

/** 한글 표기를 만들어야 하는 이름인가 — 한글이 없고, 글자(문자)가 있다. */
export function needsKoreanName(name: string): boolean {
  return !hasHangul(name) && /\p{L}/u.test(name);
}

/**
 * 이미 아는 표기로 만든 한글 이름 — 새 호출 없이, 확실한 것만.
 *  1) 원어명(nativeName)에 한글이 있으면 그것(영문 name 일 때).
 *  2) 확인된 표기 사전(공식 원어명이 분명한 곳만). 억지 음역은 하지 않는다 — 없으면 undefined(원문 유지).
 */
const KNOWN_KOREAN_NAMES: Record<string, string> = {
  "hakata natural onsen yaoji no yu": "하카타 천연온천 야오지노유", // 博多天然温泉 やおじの湯
  // 작업지시서 2026-12-19 — 색인 코스 페이지에 영문 그대로 나오던 4곳(한글 표기가 저장되지 않았음).
  "tanukikoji shopping street": "타누키코지 상점가", // 狸小路商店街 (삿포로)
  "white dragon cafe & bistro (all day breakfast)": "화이트 드래곤 카페 & 비스트로", // 방콕
  "dream beans coffee roastery": "드림 빈스 커피 로스터리", // 하노이
  "bacha coffee taipei 101": "바샤 커피 타이베이 101", // 타이베이 (Bacha Coffee → 바샤 커피)
  // 지시서 2026-12-21 — Phố Sách Hà Nội = 하노이 책 거리(쌀국수 퍼가 아니다).
  "phố sách hà nội": "하노이 책거리",
  "pho sach ha noi": "하노이 책거리",
};
export function knownKoreanName(name: string, nativeName?: string): string | undefined {
  if (!needsKoreanName(name)) return undefined;
  if (nativeName && hasHangul(nativeName)) return nativeName.trim();
  return KNOWN_KOREAN_NAMES[name.trim().toLowerCase()];
}
