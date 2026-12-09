#!/usr/bin/env python3
"""Pretendard Variable 자체 서브셋 생성 (작업지시서 2026-12-09 pretendard-font-weight).

pip install fonttools brotli 후:  python3 scripts/build-pretendard-subset.py
- 굵기 400~800 만 남김(앱이 쓰는 font-normal/medium/semibold/bold/extrabold).
- 글자: ASCII·라틴 보충·일반 문장부호 + src/ 안 문구에 실제 쓰인 한글 음절.
  빈도 상위 500자 → PretendardApp-common (첫 화면), 나머지 → PretendardApp-extra.
- 그 밖의 글자(사용자·외부 데이터의 희귀 음절)는 시스템 글꼴로 그려진다.
출력: src/app/fonts/*.woff2 + 정렬된 unicode-range 를 stdout 에 출력(globals.css 에 반영).
"""
import collections, glob, os, re, subprocess, sys, tempfile
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "node_modules/pretendard/dist/web/variable/woff2/PretendardVariable.woff2")
OUT = os.path.join(ROOT, "src/app/fonts")
LATIN = "U+0020-007E,U+00A0-00FF,U+2010-2027,U+2030-203A,U+20A9,U+20AC,U+2190-2193,U+2212,U+00B7,U+3000-303F"
cnt = collections.Counter()
for p in glob.glob(os.path.join(ROOT, "src/**/*"), recursive=True):
    if not os.path.isfile(p) or re.search(r"\.(test|spec)\.|\.woff2$|\.(png|jpg|webp|ico)$", p): continue
    try: t = open(p, encoding="utf8").read()
    except Exception: continue
    cnt.update(re.findall(r"[가-힣]", t))
ranked = [c for c, _ in cnt.most_common()]
groups = {"common": ranked[:500], "extra": ranked[500:]}
def ranges(chars):
    cps = sorted(ord(c) for c in chars); out = []; s = prev = None
    for c in cps:
        if s is None: s = prev = c
        elif c == prev + 1: prev = c
        else: out.append((s, prev)); s = prev = c
    if s is not None: out.append((s, prev))
    return ",".join(f"U+{a:X}" if a == b else f"U+{a:X}-{b:X}" for a, b in out)
tmp = tempfile.mkdtemp()
lim = os.path.join(tmp, "lim.woff2")
subprocess.check_call(["fonttools", "varLib.instancer", SRC, "wght=400:800", "-o", lim])
for name, chars in groups.items():
    tf = os.path.join(tmp, name + ".txt"); open(tf, "w", encoding="utf8").write("".join(chars))
    uni = (LATIN + ",") if name == "common" else ""
    subprocess.check_call(["fonttools", "subset", lim, f"--unicodes={uni.rstrip(',')}" if uni else "--unicodes=", f"--text-file={tf}",
        "--flavor=woff2", "--layout-features=kern", "--no-hinting", f"--output-file={OUT}/PretendardApp-{name}.woff2"])
    print(name, len(chars), "unicode-range:", (LATIN + "," if uni else "") + ranges(chars), "\n")
