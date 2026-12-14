/**
 * 코스 도시 표지 실사진 수집 (작업지시서 2026-11-30 city-cover-photos).
 * 위키미디어 공용(Commons)만. 허용 라이선스: CC0 · Public domain · CC BY · CC BY-SA.
 *
 * 1) 후보:  node scripts/fetch-course-cover-photos.mjs candidates [도시 ...]
 *    → /tmp/cover-candidates/{city}-{n}.jpg + candidates.json + sheet-{k}.jpg (눈 확인용 비교 이미지)
 * 2) 확정:  node scripts/fetch-course-cover-photos.mjs pick 도쿄=2 오사카=1 ...
 *    → public/course-covers/photos/{city}.webp (1600×900, 120KB 이하) + /tmp/cover-candidates/picked.json (출처 — src/lib/courseCoverPhotos.ts 에 옮겨 적는다)
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT_DIR = path.join(ROOT, "public/course-covers/photos");
const TMP = "/tmp/cover-candidates";
const UA = "travel-course-cover-fetch/1.0 (static curated images; contact via repo issues)";
const MAX_BYTES = 120 * 1024;
/** 후보 기준 — 기본 가로 ≥1600 · 비율 ≥1.4. 사진이 안 나오는 도시만 MIN_W=1200 MIN_RATIO=1.3 까지 완화(라이선스 조건은 그대로). */
const MIN_W = Number(process.env.MIN_W ?? 1600);
const MIN_RATIO = Number(process.env.MIN_RATIO ?? 1.4);

/** 파일명(en) → 도시 slug, 검색어 목록(앞에서부터). */
const CITIES = {
  도쿄: ["tokyo", ["Sensoji Kaminarimon Asakusa", "Tokyo Skytree skyline"]],
  오사카: ["osaka", ["Osaka Castle", "Dotonbori canal Osaka"]],
  후쿠오카: ["fukuoka", ["Fukuoka Tower Momochi", "Ohori Park Fukuoka"]],
  방콕: ["bangkok", ["Wat Arun Bangkok", "Wat Arun Chao Phraya"]],
  다낭: ["danang", ["Dragon Bridge Da Nang", "My Khe Beach Da Nang"]],
  하노이: ["hanoi", ["Hoan Kiem Lake Turtle Tower", "Hoan Kiem Lake Hanoi"]],
  세부: ["cebu", ["Basilica del Santo Nino Cebu", "Magellan's Cross Cebu", "Cebu City", "Basilica Minore del Santo Niño", "Cebu skyline", "Kawasan Falls", "Moalboal", "Oslob"]],
  홍콩: ["hongkong", ["Victoria Harbour skyline Hong Kong", "Hong Kong skyline Victoria Peak", "Hong Kong skyline", "Victoria Harbour", "Hong Kong Island night", "Tsim Sha Tsui"]],
  타이베이: ["taipei", ["Taipei 101 skyline", "Taipei 101"]],
  부산: ["busan", ["Gwangan Bridge Busan", "Haeundae Beach Busan"]],
  제주: ["jeju", ["Seongsan Ilchulbong", "Seongsan Ilchulbong Jeju"]],
  삿포로: ["sapporo", ["Sapporo Clock Tower", "Sapporo Odori Park", "Hokkaido Shrine Sapporo", "Sapporo TV Tower", "Sapporo skyline"]],
  경주: ["gyeongju", ["Bulguksa", "Bulguksa temple Gyeongju"]],
};

const ALLOWED = [
  [/^cc0|public domain|^pd\b|pdm/i, () => "CC0 / Public domain"],
  [/^cc[- ]by[- ]sa[- ]?([\d.]+)/i, (m) => `CC BY-SA ${m[1]}`],
  [/^cc[- ]by[- ]?([\d.]+)/i, (m) => `CC BY ${m[1]}`],
];
function normalizeLicense(short) {
  const s = (short ?? "").trim();
  if (/-(nc|nd)\b/i.test(s)) return null;
  for (const [re, out] of ALLOWED) { const m = s.match(re); if (m) return out(m); }
  return null;
}
const stripHtml = (v) => String(v ?? "").replace(/<[^>]*>/g, "").replace(/&amp;/g, "&").replace(/&#0?39;/g, "'").replace(/\s+/g, " ").trim();

async function politeFetch(url) {
  for (let i = 0; i < 5; i++) {
    const res = await fetch(url, { headers: { "User-Agent": UA } });
    if (res.status !== 429 && res.status < 500) return res;
    await new Promise((r) => setTimeout(r, 5000 * (i + 1)));
  }
  throw new Error("rate limited");
}
async function api(params) {
  const url = new URL("https://commons.wikimedia.org/w/api.php");
  for (const [k, v] of Object.entries({ format: "json", ...params })) url.searchParams.set(k, v);
  const res = await politeFetch(url);
  if (!res.ok) throw new Error(`api ${res.status}`);
  return res.json();
}
async function loadSharp() {
  try { return (await import("sharp")).default; } catch { /* */ }
  if (process.env.SHARP_DIR) return createRequire(path.join(process.env.SHARP_DIR, "x.js"))("sharp");
  return createRequire(path.join(ROOT, "node_modules/next/package.json"))("sharp");
}

async function search(query, limit) {
  const data = await api({
    action: "query", generator: "search", gsrsearch: `${query} filetype:bitmap`, gsrnamespace: "6", gsrlimit: "25",
    prop: "imageinfo", iiprop: "url|extmetadata|size|mime", iiurlwidth: "1600",
  });
  const pages = Object.values(data.query?.pages ?? {}).sort((a, b) => a.index - b.index);
  const out = [];
  for (const p of pages) {
    const ii = p.imageinfo?.[0];
    if (!ii || ii.mime !== "image/jpeg" || ii.width < MIN_W || ii.width / ii.height < MIN_RATIO) continue;
    const md = ii.extmetadata ?? {};
    const license = normalizeLicense(md.LicenseShortName?.value);
    if (!license) continue;
    out.push({ thumb: ii.thumburl, credit: stripHtml(md.Artist?.value).slice(0, 60) || "Wikimedia Commons", license, sourceUrl: ii.descriptionurl, title: p.title });
    if (out.length >= limit) break;
  }
  return out;
}

async function candidates(only) {
  const sharp = await loadSharp();
  await mkdir(TMP, { recursive: true });
  const all = {};
  const names = Object.keys(CITIES).filter((c) => !only.length || only.includes(c));
  for (const city of names) {
    const [slug, queries] = CITIES[city];
    const list = [];
    for (const q of queries) {
      for (const c of await search(q, Number(process.env.MAX_CANDS ?? 3))) if (!list.some((x) => x.sourceUrl === c.sourceUrl)) list.push(c);
      await new Promise((r) => setTimeout(r, 1200));
    }
    all[city] = list.slice(0, Number(process.env.MAX_CANDS ?? 3));
    for (const [i, c] of all[city].entries()) {
      const res = await politeFetch(c.thumb);
      const buf = Buffer.from(await res.arrayBuffer());
      await sharp(buf).resize(1600, 900, { fit: "cover", position: "attention" }).jpeg({ quality: 80 }).toFile(path.join(TMP, `${slug}-${i + 1}.jpg`));
      console.log(`${city} #${i + 1} ${c.license} ${c.title}`);
      await new Promise((r) => setTimeout(r, 800));
    }
  }
  await writeFile(path.join(TMP, "candidates.json"), JSON.stringify(all, null, 1));
  // 비교 시트: 도시 6행 × 후보 3열, 칸 480×270
  for (let k = 0; k * 6 < names.length; k++) {
    const comps = [];
    for (const [r, city] of names.slice(k * 6, k * 6 + 6).entries()) {
      for (let i = 0; i < all[city].length; i++) {
        const input = await sharp(path.join(TMP, `${CITIES[city][0]}-${i + 1}.jpg`)).resize(480, 270).toBuffer();
        comps.push({ input, left: i * 484, top: r * 274 });
      }
    }
    await sharp({ create: { width: 1452, height: 1644, channels: 3, background: "#fff" } }).composite(comps).jpeg({ quality: 70 }).toFile(path.join(TMP, `sheet-${k + 1}.jpg`));
  }
}

async function pick(pairs) {
  const sharp = await loadSharp();
  const all = JSON.parse(await readFile(path.join(TMP, "candidates.json"), "utf8"));
  await mkdir(OUT_DIR, { recursive: true });
  const meta = {};
  for (const pair of pairs) {
    const [city, n] = pair.split("=");
    const c = all[city]?.[Number(n) - 1];
    const slug = CITIES[city][0];
    if (!c) throw new Error(`후보 없음: ${pair}`);
    let buf;
    // 120KB 를 못 맞추면 아주 약하게 블러(디테일 줄임)를 더해 다시 시도한다.
    for (const blur of [0, 0.5, 0.8, 1.1]) {
      for (const q of [80, 70, 60, 50, 42, 35, 30, 25, 20, 15]) {
        let img = sharp(path.join(TMP, `${slug}-${n}.jpg`));
        if (blur) img = img.blur(blur);
        buf = await img.webp({ quality: q, effort: 6, smartSubsample: true }).toBuffer();
        if (buf.length <= MAX_BYTES) break;
      }
      if (buf.length <= MAX_BYTES) break;
    }
    await writeFile(path.join(OUT_DIR, `${slug}.webp`), buf);
    meta[slug] = { src: `/course-covers/photos/${slug}.webp`, credit: c.credit, license: c.license, sourceUrl: c.sourceUrl, spot: "" };
    console.log(`+ ${city} ${Math.round(buf.length / 1024)}KB ${c.sourceUrl}`);
  }
  await writeFile(path.join(TMP, "picked.json"), JSON.stringify(meta, null, 2));
}

const [cmd, ...rest] = process.argv.slice(2);
(cmd === "candidates" ? candidates(rest) : cmd === "pick" ? pick(rest) : Promise.reject(new Error("candidates | pick"))).catch((e) => { console.error(e); process.exit(1); });
