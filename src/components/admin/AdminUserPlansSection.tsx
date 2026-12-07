"use client";

import { useEffect, useState } from "react";
import { PLAN_ORIGIN_LABELS, PLAN_PURPOSE_LABELS, type UserPlansResponse } from "@/lib/adminUserPlans";

const PAGE = 50;
const fmt = (iso: string) => new Date(iso).toLocaleDateString("ko-KR", { year: "2-digit", month: "numeric", day: "numeric" });

/** 관리자 "사용자 계획" — 회원번호와 숫자만(닉네임·이메일·제목·장소 이름은 서버가 내려주지도 않는다). */
export function AdminUserPlansSection() {
  const [data, setData] = useState<UserPlansResponse | null>(null);
  const [failed, setFailed] = useState(false);
  const [shown, setShown] = useState(PAGE);
  const [open, setOpen] = useState<number | null>(null);

  useEffect(() => {
    fetch("/api/admin/user-plans")
      .then((r) => (r.ok ? (r.json() as Promise<UserPlansResponse>) : Promise.reject(new Error(String(r.status)))))
      .then(setData)
      .catch(() => setFailed(true));
  }, []);

  if (failed) return <p className="mt-10 text-center text-[13px] text-rose-500">불러오지 못했어요</p>;
  if (!data) return <p className="mt-10 text-center text-[13px] text-slate-500">불러오는 중…</p>;

  const { summary: s, users } = data;
  const d = s.distribution;
  const bars = [
    ["0개", d.zero],
    ["1개", d.one],
    ["2~3개", d.twoToThree],
    ["4개 이상", d.fourPlus],
  ] as const;
  const maxBar = Math.max(1, ...bars.map(([, n]) => n));
  const tile = "min-w-0 rounded-2xl border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900";

  return (
    <div className="space-y-4">
      <p className="text-[12px] leading-snug text-slate-500">회원번호와 숫자만 보여요. 직접 만든 계획과 담아온 계획만 세고, 코스 원본·작업 중 임시 계획은 빼요.</p>
      <div className="grid grid-cols-3 gap-2">
        <div className={tile}>
          <p className="text-[12px] font-medium text-slate-500">계획 있는 사용자</p>
          <p className="mt-1 text-2xl font-bold tabular-nums text-slate-900 dark:text-white">{s.usersWithPlans.toLocaleString()}</p>
          <p className="text-[12px] text-slate-500">전체 가입자 {s.totalUsers.toLocaleString()}명 중</p>
        </div>
        <div className={tile}>
          <p className="text-[12px] font-medium text-slate-500">1인당 평균 계획</p>
          <p className="mt-1 text-2xl font-bold tabular-nums text-slate-900 dark:text-white">{s.avgPlansPerOwner}</p>
          <p className="text-[12px] text-slate-500">계획 있는 사용자 기준</p>
        </div>
        <div className={tile}>
          <p className="text-[12px] font-medium text-slate-500">최근 30일 수정</p>
          <p className="mt-1 text-2xl font-bold tabular-nums text-slate-900 dark:text-white">{s.editedLast30Days.toLocaleString()}</p>
          <p className="text-[12px] text-slate-500">계획을 고친 사용자</p>
        </div>
      </div>

      <div className={tile}>
        <p className="text-[12px] font-medium text-slate-500">계획 수별 사용자 (전체 가입자 기준)</p>
        <div className="mt-2 space-y-1.5">
          {bars.map(([label, n]) => (
            <div key={label} className="flex items-center gap-2 text-[12.5px]">
              <span className="w-14 shrink-0 text-slate-600 dark:text-slate-300">{label}</span>
              <div className="h-3 flex-1 overflow-hidden rounded bg-slate-100 dark:bg-slate-800">
                <div className="h-full rounded bg-brand-600" style={{ width: `${(n / maxBar) * 100}%` }} />
              </div>
              <span className="w-12 shrink-0 text-right font-semibold tabular-nums text-slate-900 dark:text-white">{n.toLocaleString()}명</span>
            </div>
          ))}
        </div>
      </div>

      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <p className="px-3 pt-3 text-[12px] font-medium text-slate-500">사용자 (마지막 수정 순) · 용도는 추정이에요 · 눌러서 계획 보기</p>
        {users.length === 0 && <p className="px-3 py-6 text-center text-[13px] text-slate-500">아직 계획을 가진 사용자가 없어요</p>}
        <div className="divide-y divide-slate-100 dark:divide-slate-800">
          {users.slice(0, shown).map((u) => (
            <div key={u.userId}>
              <button
                type="button"
                onClick={() => setOpen(open === u.userId ? null : u.userId)}
                aria-expanded={open === u.userId}
                className="w-full px-3 py-2.5 text-left text-[12.5px]"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-slate-900 dark:text-white">
                    회원 #{u.userId} <span className="font-normal text-slate-500">· 가입 {u.joinedMonth}</span>
                  </span>
                  <span className="shrink-0 tabular-nums text-slate-500">{fmt(u.lastUpdatedAt)}</span>
                </div>
                <p className="mt-0.5 text-slate-600 dark:text-slate-300">
                  계획 {u.planCount}개 · 국내 {u.domestic} / 해외 {u.international} · 날짜 정함 {u.datedPlans} · 평균 {u.avgDays}일 · {u.avgPlaces}곳
                </p>
                <p className="text-[11.5px] text-slate-500">
                  {(Object.keys(PLAN_ORIGIN_LABELS) as (keyof typeof PLAN_ORIGIN_LABELS)[])
                    .filter((k) => u.byOrigin[k] > 0)
                    .map((k) => `${PLAN_ORIGIN_LABELS[k]} ${u.byOrigin[k]}`)
                    .join(" · ")}
                  {" · "}용도(추정) {u.purpose ? PLAN_PURPOSE_LABELS[u.purpose] : "분류 없음"}
                </p>
              </button>
              {open === u.userId && (
                <ul className="bg-slate-50 px-3 py-2 text-[12px] text-slate-600 dark:bg-slate-950 dark:text-slate-300">
                  {u.plans.map((p, i) => (
                    <li key={i} className="flex justify-between gap-2 py-0.5">
                      <span>
                        {p.region === "domestic" ? "국내" : "해외"} · {p.days}일 · {p.placeCount}곳 · {PLAN_ORIGIN_LABELS[p.origin]}
                      </span>
                      <span className="shrink-0 tabular-nums text-slate-500">{fmt(p.updatedAt)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ))}
        </div>
        {shown < users.length && (
          <button type="button" onClick={() => setShown(shown + PAGE)} className="w-full border-t border-slate-100 py-2.5 text-[12.5px] font-semibold text-brand-700 dark:border-slate-800">
            {Math.min(PAGE, users.length - shown)}명 더 보기
          </button>
        )}
      </div>
    </div>
  );
}
