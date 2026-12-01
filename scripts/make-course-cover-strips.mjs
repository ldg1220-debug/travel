/**
 * 코스 커버 띠 사진 생성 — 작업지시서 2026-12-01 course-cover-strip.
 * public/course-covers/photos/*.webp(1600×900)를 object-center 기준으로 1600×480(10:3) 로 잘라
 * public/course-covers/strips/*.webp 에 저장한다. 홈 카드가 쓰는 photos 는 건드리지 않는다.
 * 실행: node scripts/make-course-cover-strips.mjs   (sharp 는 next 의존성에서 가져온다)
 */
import { mkdir, readdir } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SRC = path.join(ROOT, "public/course-covers/photos");
const OUT = path.join(ROOT, "public/course-covers/strips");
const W = 1600;
const H = 480;

async function loadSharp() {
  try { return (await import("sharp")).default; } catch { /* */ }
  return createRequire(path.join(ROOT, "node_modules/next/package.json"))("sharp");
}

const sharp = await loadSharp();
await mkdir(OUT, { recursive: true });
for (const f of (await readdir(SRC)).filter((n) => n.endsWith(".webp"))) {
  const info = await sharp(path.join(SRC, f)).resize(W, H, { fit: "cover", position: "centre" }).webp({ quality: 80 }).toFile(path.join(OUT, f));
  console.log(f, `${W}x${H}`, `${Math.round(info.size / 1024)}KB`);
}
