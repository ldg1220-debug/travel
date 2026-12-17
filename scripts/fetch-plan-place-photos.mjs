/**
 * 계획(/planner) 일정 카드 썸네일용 무료 사진 수집 (이슈 #669).
 *
 * 장소 표 → 위키미디어 공용(Commons) 검색 → 라이선스·비율·파일명 확인 → 가로 240px webp 저장 →
 * src/lib/planPlacePhotos.ts 를 통째로 다시 쓴다. API 키 불필요. Google 호출 0.
 *
 * 실행:  npx tsx scripts/fetch-plan-place-photos.mjs [--force] [한글이름 ...]
 *  - public/plan-places/{slug}.webp 가 이미 있고 기록도 있으면 건너뛴다(--force 로 재수집).
 *  - 허용 라이선스: CC0 · Public domain · CC BY · CC BY-SA (NC·ND·불명은 버림). 가로 사진(비율 ≥ 1.2)만.
 *  - 정확도 우선: 파일 제목에 핵심 고유명사(key)가 모두 들어 있는 결과만 채택. 없으면 건너뛴다(아이콘 칸).
 *  - 식당·카페·숙소 같은 특정 업소는 표에 넣지 않는다.
 */
import { mkdir, readFile, writeFile, access } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT_DIR = path.join(ROOT, "public/plan-places");
const META_FILE = path.join(ROOT, "src/lib/planPlacePhotos.ts");
const WIDTH = 240;
const MAX_BYTES = 25 * 1024;
const MIN_RATIO = 1.2;
const UA = "travel-plan-place-photo-fetch/1.0 (static curated images; contact via repo issues)";

/**
 * [한글 이름, Commons 검색어, 핵심 고유명사(파일 제목에 전부 있어야 함, 대소문자·악센트 무시), 다른 표기[]]
 * slug 는 검색어에서 자동 생성한다.
 */
const PLACES = [
  ["하카타역", "Hakata Station", ["hakata"], ["하카타 역", "JR하카타역"]],
  ["텐진", "Tenjin Fukuoka", ["tenjin"], []],
  ["나카스", "Nakasu Fukuoka", ["nakasu"], ["나카스 야타이"]],
  ["다자이후 텐만구", "Dazaifu Tenmangu", ["dazaifu"], []],
  ["구시다 신사", "Kushida Shrine", ["kushida"], []],
  ["오호리 공원", "Ohori Park", ["ohori"], []],
  ["후쿠오카 성 조견로", "Fukuoka Castle ruins", ["fukuoka castle"], ["후쿠오카 성"]],
  ["하카타 포트 타워", "Hakata Port Tower", ["hakata port tower"], []],
  ["카와바타 상점가", "Kawabata Shopping Arcade", ["kawabata"], []],
  ["도쿄 스카이트리", "Tokyo Skytree", ["skytree"], []],
  ["메이지 신궁", "Meiji Jingu", ["meiji"], []],
  ["신주쿠 교엔", "Shinjuku Gyoen", ["shinjuku gyoen"], []],
  ["우에노 공원", "Ueno Park", ["ueno"], []],
  ["우에노 아메요코 상점가", "Ameyoko", ["ameyoko"], ["아메요코"]],
  ["도쿄역", "Tokyo Station Marunouchi", ["tokyo station"], []],
  ["신주쿠역", "Shinjuku Station", ["shinjuku station"], []],
  ["쓰텐카쿠 전망대", "Tsutenkaku", ["tsutenkaku"], ["쓰텐카쿠", "츠텐카쿠"]],
  ["구로몬 시장", "Kuromon Market", ["kuromon"], []],
  ["신사이바시스지", "Shinsaibashi", ["shinsaibashi"], []],
  ["유니버설 스튜디오 재팬", "Universal Studios Japan", ["universal studios japan"], []],
  ["우메다 스카이 빌딩 공중정원 전망대", "Umeda Sky Building", ["umeda sky"], ["우메다 스카이 빌딩"]],
  ["오사카역", "Osaka Station City", ["osaka station"], ["우메다역"]],
  ["난바역", "Namba Station", ["namba"], ["난바"]],
  ["방콕 왕궁", "Grand Palace Bangkok", ["grand palace"], []],
  ["왓 포", "Wat Pho", ["wat pho"], []],
  ["짜뚜짝 주말시장", "Chatuchak Market", ["chatuchak"], []],
  ["사란롬 궁전", "Saranrom", ["saranrom"], []],
  ["마하깐 요새", "Mahakan Fort", ["mahakan"], []],
  ["방람푸 시장", "Banglamphu", ["banglamphu"], []],
  ["마블마운틴", "Marble Mountains Da Nang", ["marble mountains"], ["오행산"]],
  ["린응사", "Linh Ung Pagoda", ["linh ung"], []],
  ["바나 힐", "Ba Na Hills", ["ba na hills"], ["바나힐", "골든 브릿지"]],
  ["한시장", "Han Market Da Nang", ["han market"], []],
  ["다낭 대성당", "Da Nang Cathedral", ["da nang cathedral"], []],
  ["하노이 문묘", "Temple of Literature Hanoi", ["literature"], ["문묘"]],
  ["호찌민 묘소", "Ho Chi Minh Mausoleum", ["ho chi minh mausoleum"], []],
  ["못꼿 사원(일주사)", "One Pillar Pagoda", ["one pillar"], ["일주사", "못꼿 사원"]],
  ["탕롱황성", "Imperial Citadel of Thang Long", ["thang long"], []],
  ["쩐꾸옥 사원", "Tran Quoc Pagoda", ["tran quoc"], []],
  ["하노이 기찻길", "Hanoi Train Street", ["train street"], []],
  ["36거리(구시가지)", "Hanoi Old Quarter", ["old quarter"], ["하노이 구시가지"]],
  ["산토니뇨 성당", "Basilica del Santo Niño Cebu", ["santo nino"], []],
  ["산 페드로 요새", "Fort San Pedro Cebu", ["san pedro"], []],
  ["탑스 언덕 전망대", "Tops Lookout Cebu", ["tops"], []],
  ["빅토리아 피크", "Victoria Peak Hong Kong", ["peak"], ["더 피크"]],
  ["스타의 거리", "Avenue of Stars Hong Kong", ["avenue of stars"], []],
  ["스타페리 터미널 (침사추이)", "Star Ferry Tsim Sha Tsui", ["star ferry"], ["스타페리"]],
  ["템플스트리트 야시장", "Temple Street Night Market", ["temple street"], []],
  ["만모 사원", "Man Mo Temple", ["man mo"], []],
  ["홍콩해양공원", "Ocean Park Hong Kong", ["ocean park"], []],
  ["용산사", "Longshan Temple Taipei", ["longshan"], ["룽산사"]],
  ["중정기념당", "Chiang Kai-shek Memorial Hall", ["memorial hall"], ["중정 기념당"]],
  ["국립고궁박물원", "National Palace Museum Taipei", ["national palace museum"], []],
  ["스린 야시장", "Shilin Night Market", ["shilin"], []],
  ["중산공원", "Zhongshan Park Taipei", ["zhongshan"], []],
  ["해운대해수욕장", "Haeundae Beach", ["haeundae"], ["해운대"]],
  ["자갈치시장", "Jagalchi Market", ["jagalchi"], []],
  ["부산역", "Busan Station", ["busan station"], []],
  ["섭지코지", "Seopjikoji", ["seopjikoji"], []],
  ["우도", "Udo Island Jeju", ["udo"], []],
  ["협재해수욕장", "Hyeopjae Beach", ["hyeopjae"], []],
  ["천지연폭포", "Cheonjiyeon Falls", ["cheonjiyeon"], []],
  ["쇠소깍", "Soesokkak", ["soesokkak"], []],
  ["오설록 티 뮤지엄", "Osulloc Tea Museum", ["osulloc"], []],
  ["첨성대", "Cheomseongdae", ["cheomseongdae"], []],
  ["동궁과 월지", "Donggung Palace and Wolji Pond", ["donggung"], ["안압지"]],
  ["경주 월정교", "Woljeonggyo", ["woljeonggyo"], ["월정교"]],
  ["경주타워", "Gyeongju Tower", ["gyeongju tower"], []],
  ["대릉원", "Daereungwon", ["daereungwon"], []],
];

const ALLOWED = [
  [/^cc0|public domain|^pd\b|pdm/i, "CC0 / Public domain"],
  [/^cc[- ]by[- ]sa[- ]?([\d.]+)/i, (m) => `CC BY-SA ${m[1]}`],
  [/^cc[- ]by[- ]?([\d.]+)/i, (m) => `CC BY ${m[1]}`],
];

function normalizeLicense(short) {
  const s = (short ?? "").trim();
  if (/-(nc|nd)\b/i.test(s)) return null;
  for (const [re, out] of ALLOWED) {
    const m = s.match(re);
    if (m) return typeof out === "function" ? out(m) : out;
  }
  return null;
}

const stripHtml = (v) => String(v ?? "").replace(/<[^>]*>/g, "").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
/** 악센트 제거 + 소문자 + 기호를 공백으로 — 파일 제목 비교용. */
const fold = (s) => String(s).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const slugOf = (query) => fold(query).replace(/ /g, "-");

async function politeFetch(url) {
  for (let i = 0; i < 5; i++) {
    const res = await fetch(url, { headers: { "User-Agent": UA } });
    if (res.status !== 429 && res.status < 500) return res;
    const wait = Number(res.headers.get("retry-after")) || 5 * (i + 1);
    await new Promise((r) => setTimeout(r, wait * 1000));
  }
  throw new Error("commons rate limited");
}

async function api(params) {
  const url = new URL("https://commons.wikimedia.org/w/api.php");
  for (const [k, v] of Object.entries({ format: "json", ...params })) url.searchParams.set(k, v);
  const res = await politeFetch(url);
  if (!res.ok) throw new Error(`commons api ${res.status}`);
  return res.json();
}

async function findImage(query, keys) {
  const data = await api({
    action: "query", generator: "search", gsrsearch: `${query} filetype:bitmap`, gsrnamespace: "6", gsrlimit: "20",
    prop: "imageinfo", iiprop: "url|extmetadata|size|mime", iiurlwidth: String(WIDTH * 2),
  });
  const pages = Object.values(data.query?.pages ?? {}).sort((a, b) => a.index - b.index);
  for (const p of pages) {
    const ii = p.imageinfo?.[0];
    if (!ii || !/^image\/(jpeg|png)$/.test(ii.mime) || ii.width < WIDTH || ii.width / ii.height < MIN_RATIO) continue;
    const title = fold(String(p.title ?? "").replace(/^File:/i, "").replace(/\.[a-z]+$/i, ""));
    if (!keys.every((k) => title.includes(fold(k)))) continue;
    const md = ii.extmetadata ?? {};
    const license = normalizeLicense(md.LicenseShortName?.value);
    if (!license) continue;
    const credit = stripHtml(md.Artist?.value).slice(0, 80) || "Wikimedia Commons";
    return { thumb: ii.thumburl, credit, license, sourceUrl: ii.descriptionurl };
  }
  return null;
}

async function loadSharp() {
  try { return (await import("sharp")).default; } catch { /* next 가 들고 있는 sharp 로 대체 */ }
  const req = createRequire(path.join(ROOT, "node_modules/next/package.json"));
  return req("sharp");
}

/** 기존 기록 — 파일 안의 JSON 리터럴을 읽는다(없으면 빈 객체). */
async function readExisting() {
  try {
    const src = await readFile(META_FILE, "utf8");
    const m = src.match(/PLAN_PLACE_PHOTOS[^=]*=\s*(\{[\s\S]*?\n\});/);
    return m ? JSON.parse(m[1].replace(/,(\s*[}\]])/g, "$1")) : {};
  } catch { return {}; }
}

function renderFile(photos, aliases) {
  const entries = (obj) => JSON.stringify(obj, null, 2);
  return `/**
 * 계획(/planner) 일정 카드 썸네일용 무료 사진 출처 기록 — 생성 파일, 직접 고치지 말 것. (이슈 #669)
 * 채우는 방법: npx tsx scripts/fetch-plan-place-photos.mjs  (이 파일을 통째로 다시 쓴다)
 * 위키미디어 공용(Commons) CC0 · Public domain · CC BY · CC BY-SA 만. 이미지는 public/plan-places/ 에 있다.
 * 검색해도 맞는 사진이 없는 장소는 여기에 없고, 카드는 분류 아이콘 칸을 그린다.
 */
export interface PlanPlacePhotoRecord {
  /** 사이트 루트 기준 경로 — /plan-places/{slug}.webp */
  src: string;
  credit: string;
  license: string;
  sourceUrl: string;
}

/** 한글 이름 → 사진. */
export const PLAN_PLACE_PHOTOS: Record<string, PlanPlacePhotoRecord> = ${entries(photos)};

/** 같은 장소의 다른 표기 → PLAN_PLACE_PHOTOS 의 한글 이름. */
export const PLAN_PLACE_PHOTO_ALIASES: Record<string, string> = ${entries(aliases)};
`;
}

async function main() {
  const args = process.argv.slice(2);
  const force = args.includes("--force");
  const only = args.filter((a) => !a.startsWith("--"));
  const sharp = await loadSharp();
  await mkdir(OUT_DIR, { recursive: true });
  const photos = await readExisting();
  const skipped = [];
  let got = 0;
  for (const [name, query, keys] of PLACES) {
    if (only.length && !only.includes(name)) continue;
    const slug = slugOf(query);
    const file = path.join(OUT_DIR, `${slug}.webp`);
    const exists = await access(file).then(() => true, () => false);
    if (exists && photos[name] && !force) { got++; continue; }
    try {
      const found = await findImage(query, keys);
      if (!found) { console.log(`- ${name} 건너뜀: 제목이 맞는 허용 라이선스 가로 사진 없음 (${query})`); skipped.push(name); delete photos[name]; continue; }
      const res = await politeFetch(found.thumb);
      if (!res.ok) { console.log(`- ${name} 건너뜀: 다운로드 ${res.status}`); skipped.push(name); continue; }
      const input = Buffer.from(await res.arrayBuffer());
      let buf;
      for (const q of [75, 65, 55, 45, 35]) {
        buf = await sharp(input).resize({ width: WIDTH, withoutEnlargement: true }).webp({ quality: q }).toBuffer();
        if (buf.length <= MAX_BYTES) break;
      }
      if (buf.length > MAX_BYTES) { console.log(`- ${name} 건너뜀: ${Math.round(buf.length / 1024)}KB 초과`); skipped.push(name); continue; }
      await writeFile(file, buf);
      photos[name] = { src: `/plan-places/${slug}.webp`, credit: found.credit, license: found.license, sourceUrl: found.sourceUrl };
      got++;
      console.log(`+ ${name} ${Math.round(buf.length / 1024)}KB ${found.license} ${found.sourceUrl}`);
    } catch (e) {
      console.log(`- ${name} 실패: ${e.message}`);
      skipped.push(name);
    }
    await new Promise((r) => setTimeout(r, 1500));
  }
  const sorted = Object.fromEntries(Object.entries(photos).sort(([a], [b]) => a.localeCompare(b, "ko")));
  const aliases = {};
  for (const [name, , , alts] of PLACES) {
    if (!sorted[name]) continue;
    for (const alt of alts) aliases[alt] = name;
  }
  await writeFile(META_FILE, renderFile(sorted, aliases));
  console.log(`\n받은 장소 ${Object.keys(sorted).length} / ${PLACES.length}`);
  if (skipped.length) console.log(`건너뜀: ${skipped.join(", ")}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
