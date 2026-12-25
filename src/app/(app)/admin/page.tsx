"use client";

import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useSession } from "next-auth/react";
import { fetchAdminStats, sendAnnouncement, type AdminStats } from "@/lib/api";
import { isRootAdmin } from "@/lib/server/rootAdmin";
import { recordedDayCount, usageLevel, type UsageLevel } from "@/lib/adminMetrics";
import { AdminSubNav } from "@/components/admin/AdminSubNav";
import { AdminUsersSection } from "@/components/admin/AdminUsersSection";
import { AdminUserPlansSection } from "@/components/admin/AdminUserPlansSection";
import { ANNOUNCEMENT_MAX_LENGTH } from "@/lib/announcement";
import { CORE_METRIC_EVENTS, FEATURE_EVENT_LABELS } from "@/lib/featureEventLabels";

const LABELS: Record<string, string> = FEATURE_EVENT_LABELS;


/** 관리자/부관리자 전체 공지 발송 — 알림 벨의 "공지" 탭에 쌓인다. */
function AnnouncementForm() {
  const [message, setMessage] = useState("");
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleSend = async () => {
    const trimmed = message.trim();
    if (!trimmed) return;
    if (!window.confirm(`정말 전체 사용자에게 이 공지를 보낼까요?\n\n"${trimmed}"`)) return;

    setSending(true);
    setError(null);
    setResult(null);
    try {
      const { count } = await sendAnnouncement(trimmed);
      setMessage("");
      setResult(`${count.toLocaleString()}명에게 공지를 보냈어요`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "공지 발송에 실패했어요");
    } finally {
      setSending(false);
    }
  };

  return (
    <section>
      <h2 className="mb-2 text-[13px] font-semibold text-slate-500">전체 공지 발송</h2>
      <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
        <textarea
          value={message}
          onChange={(e) => setMessage(e.target.value.slice(0, ANNOUNCEMENT_MAX_LENGTH))}
          placeholder="전체 사용자의 알림 벨에 보낼 공지 내용을 입력하세요"
          rows={6}
          className="w-full resize-y rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-[13px] outline-none focus:border-brand-500 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
        />
        <div className="mt-2 flex items-center justify-between">
          <span className="text-[11px] text-slate-500">
            {message.length}/{ANNOUNCEMENT_MAX_LENGTH}
          </span>
          <button
            onClick={handleSend}
            disabled={sending || !message.trim()}
            className="rounded-full bg-brand-700 px-4 py-1.5 text-[12.5px] font-semibold text-white transition-colors hover:bg-brand-800 disabled:opacity-50"
          >
            {sending ? "발송 중…" : "전체 발송"}
          </button>
        </div>
        {result && <p className="mt-2 text-[12px] font-medium text-success-600">{result}</p>}
        {error && <p className="mt-2 text-[12px] text-rose-500">{error}</p>}
      </div>
    </section>
  );
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString("ko-KR", { month: "short", day: "numeric" });
}

function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString("ko-KR", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

function VisitStatCard({ label, visits, visitors, note }: { label: string; visits: number; visitors: number | null; note?: string }) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
      <p className="text-[12px] font-medium text-slate-500">{label}</p>
      <p className="mt-1 text-[13px] text-slate-500">
        방문 <b className="text-lg tabular-nums text-slate-900 dark:text-white">{visits.toLocaleString()}</b>
      </p>
      <p className="text-[13px] text-slate-500">
        방문자 <b className="text-lg tabular-nums text-slate-900 dark:text-white">{visitors == null ? "–" : visitors.toLocaleString()}</b>
      </p>
      {note && <p className="text-[10px] text-slate-400">{note}</p>}
    </div>
  );
}

function StatCard({ label, value, sub }: { label: string; value: number; sub?: string }) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
      <p className="text-[12px] font-medium text-slate-500">{label}</p>
      <p className="mt-1 text-2xl font-bold tabular-nums text-slate-900 dark:text-white">{value.toLocaleString()}</p>
      {sub && <p className="mt-0.5 text-[12px] text-slate-500">{sub}</p>}
    </div>
  );
}


const SOURCE_LABELS: Record<string, string> = { blog: "블로그", naver_blog: "네이버 블로그", instagram_dm: "인스타 DM", threads: "스레드", search: "검색", social: "그 외 SNS", direct: "직접", other: "기타" };
const LANDING_LABELS: Record<string, string> = { home: "홈", course: "코스", discover: "탐색", planner: "플래너", other: "기타" };
const AFFILIATE_LABELS: Record<string, string> = { lodging_click: "숙소", esim_click: "eSIM", ticket_click: "입장권", flight_click: "항공권", gear_click: "준비물" };
const FUNNEL_LABELS: Record<string, string> = {
  course_visit: "코스 페이지 방문",
  course_page_cta_click: "내 일정 만들기 클릭",
  course_plan_view: "일정 보기",
  plan_copy_click: "담아가기 클릭",
  plan_copy_completed: "담아가기 완료",
};
const USAGE_COLOR: Record<UsageLevel, string> = { ok: "text-slate-900 dark:text-white", warn: "text-orange-500", danger: "text-rose-600" };

const SKU_LABELS: Record<string, string> = {
  "text-pro": "장소 검색(코스용)",
  "text-enterprise": "장소 검색(사용자)",
  "details-enterprise": "장소 상세 정보",
  "details-pro": "장소 상세(기본)",
  photos: "장소 사진",
  static: "지도 그림",
  routes: "길찾기 경로",
};
const USAGE_WORD: Record<UsageLevel, string> = { ok: "여유", warn: "보통", danger: "주의" };
const USAGE_BAR: Record<UsageLevel, string> = { ok: "bg-brand-600", warn: "bg-orange-500", danger: "bg-rose-600" };

const HATCH_STYLE: React.CSSProperties = {
  height: "20px",
  backgroundImage: "repeating-linear-gradient(45deg, rgba(148,163,184,0.45) 0 2px, transparent 2px 5px)",
};

/** 7일·30일 합계가 기록 기간보다 길면 "(n일치)". */
function spanNote(windowDays: number, recordedDays: number): string {
  return recordedDays > 0 && recordedDays < windowDays ? ` (${recordedDays}일치)` : "";
}

function SummaryTile({ title, desc, s, sub }: { title: string; desc: string; s: NonNullable<NonNullable<AdminStats["core"]>["summary"]["humanVisits"]>| null; sub?: string }) {
  if (!s) return <FailedTile title={title} />;
  let delta: React.ReactNode;
  if (!s.comparable) delta = <span className="text-slate-500">비교 전</span>;
  else if (s.last7 < 5 && s.prev7 < 5) delta = <span className="text-slate-500">지난주 {s.prev7} → 이번주 {s.last7}</span>;
  else if (s.change == null) delta = <span className="text-slate-500">지난 7일 0</span>;
  else if (s.change === 0) delta = <span className="text-slate-500">– 변화 없음</span>;
  else if (s.change > 0) delta = <span className="font-semibold text-success-600">▲ {s.change}%</span>;
  else delta = <span className="font-semibold text-rose-500">▼ {Math.abs(s.change)}%</span>;
  return (
    <div className="min-w-0 rounded-2xl border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
      <p className="text-[12px] font-medium text-slate-500">{title}</p>
      <p className="mt-1 text-2xl font-bold tabular-nums text-slate-900 dark:text-white">{s.last7.toLocaleString()}</p>
      {sub && <p className="text-[12px] font-medium text-slate-600 dark:text-slate-300">{sub}</p>}
      <p className="text-[12px]">{delta}</p>
      <p className="mt-1 break-keep text-[12px] leading-snug text-slate-500">{desc}</p>
    </div>
  );
}

function FailedTile({ title }: { title: string }) {
  return (
    <div className="min-w-0 rounded-2xl border border-rose-200 bg-white p-3 dark:border-rose-900 dark:bg-slate-900">
      <p className="text-[12px] font-medium text-slate-500">{title}</p>
      <p className="mt-2 text-[13px] font-semibold text-rose-500">불러오기 실패</p>
    </div>
  );
}

function FailedNote() {
  return <p className="py-1 text-[13px] font-semibold text-rose-500">불러오기 실패</p>;
}

function RecordingNote({ core }: { core: NonNullable<AdminStats["core"]> }) {
  return (
    <p className="mt-1.5 text-[12px] text-slate-500">
      {core.recordingStart ? `${core.recordingStart}부터 기록 · 회색 빗금은 기록 시작 전(0이 아님)` : "아직 기록된 방문이 없어요"}
    </p>
  );
}

function CoreCard({ title, note, children }: { title: string; note?: string; children: React.ReactNode }) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
      <p className="text-[12px] font-medium text-slate-500">{title}</p>
      {note && <p className="mt-0.5 text-[12px] leading-snug text-slate-500">{note}</p>}
      <div className="mt-2">{children}</div>
    </div>
  );
}

function Row({ label, cols }: { label: string; cols: (string | number)[] }) {
  return (
    <div className="flex items-center justify-between gap-2 py-1 text-[12.5px]">
      <span className="min-w-0 flex-1 truncate text-slate-700 dark:text-slate-200">{label}</span>
      {cols.map((c, i) => (
        <span key={i} className="w-14 shrink-0 text-right tabular-nums font-semibold text-slate-900 dark:text-white">
          {typeof c === "number" ? c.toLocaleString() : c}
        </span>
      ))}
    </div>
  );
}

/** 핵심 지표 — 사람 방문(로봇 제외)·유입 경로·제휴 클릭·저장 퍼널·Google 무료 사용량. */
function CoreMetricsSection({ core, errors }: { core: AdminStats["core"]; errors: string[] }) {
  const hv = core?.humanVisits ?? null;
  const max = Math.max(1, ...(hv?.trend ?? []).map((t) => t.count));
  const vt = hv?.visitorTotals ?? null;
  const vStart = core?.visitorRecordingStart ?? null;
  const visitorNote = (windowDays: number) => {
    if (!vStart) return "방문자 기록 전";
    const days = hv ? recordedDayCount(vStart, hv.trend[hv.trend.length - 1].date) : 0;
    return days < windowDays ? `방문자 ${days}일치` : "";
  };

  return (
    <section>
      <h2 className="mb-2 text-[13px] font-semibold text-slate-500">핵심 지표</h2>
      <p className="-mt-1 mb-2 text-[12px] text-slate-500">최근 7일, 지난 7일과 비교한 숫자예요.</p>
      {errors.length > 0 && (
        <p role="alert" className="mb-2 rounded-xl border border-rose-200 bg-rose-50 p-2.5 text-[12px] leading-snug text-rose-600 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300">
          일부 지표를 못 불러왔어요: {errors.join(" · ")}
        </p>
      )}
      <div className="mb-2.5 grid grid-cols-3 gap-2">
        <SummaryTile title="사람 방문 (7일)" desc="방문 = 탭을 열 때마다 · 방문자 = 같은 사람은 1명. 많을수록 좋음" s={core?.summary.humanVisits ?? null} sub={core?.visitors7 == null ? undefined : vStart ? `방문자 ${core.visitors7.toLocaleString()}` : "방문자 기록 전"} />
        <SummaryTile title="일정 저장 (7일)" desc="코스를 내 일정으로 담아간 수" s={core?.summary.planSaved ?? null} />
        <SummaryTile title="제휴 클릭 (7일)" desc="숙소·eSIM·입장권·항공권 링크 클릭 합계" s={core?.summary.affiliate ?? null} />
      </div>
      <div className="space-y-2.5">
        <CoreCard title="사람 방문 (로봇 제외)" note="방문 = 탭을 열 때마다(하루 1번) · 방문자 = 같은 사람은 1명(같은 브라우저 기준, 로그인하면 기기 달라도 1명). 로봇 제외. 막대는 방문, 진한 막대는 방문자">
          {!hv || !core ? <FailedNote /> : (<>
          <div className="grid grid-cols-3 gap-2.5">
            <VisitStatCard label="오늘" visits={hv.totals.today} visitors={vStart && vt ? vt.today : null} note={visitorNote(1)} />
            <VisitStatCard label={`7일${spanNote(7, core!.recordedDays)}`} visits={hv.totals.last7} visitors={vStart && vt ? vt.last7 : null} note={visitorNote(7)} />
            <VisitStatCard label={`30일${spanNote(30, core!.recordedDays)}`} visits={hv.totals.last30} visitors={vStart && vt ? vt.last30 : null} note={visitorNote(30)} />
          </div>
          <div className="mt-3 flex h-20 items-end gap-1">
            {hv.trend.map((t) => (
              <div key={t.date} className="min-w-0 flex-1" title={t.recorded ? `${formatDate(t.date)} · 방문 ${t.count}${t.visitorsRecorded ? ` · 방문자 ${t.visitors}` : ""}` : `${formatDate(t.date)} · 기록 시작 전`}>
                {t.recorded ? (
                  <div className="relative w-full" style={{ height: `${Math.max(3, (t.count / max) * 80)}px` }}>
                    <div className="absolute inset-0 rounded-t bg-brand-600/40" />
                    {t.visitorsRecorded && <div className="absolute inset-x-0 bottom-0 rounded-t bg-brand-600" style={{ height: `${t.count > 0 ? Math.min(100, (t.visitors / t.count) * 100) : 0}%` }} />}
                  </div>
                ) : (
                  <div className="w-full rounded-t" style={HATCH_STYLE} />
                )}
              </div>
            ))}
          </div>
          <div className="mt-1 flex justify-between text-[10px] text-slate-500">
            <span>{formatDate(hv.trend[0].date)}</span>
            <span>{formatDate(hv.trend[hv.trend.length - 1].date)}</span>
          </div>
          <RecordingNote core={core} />
          </>)}
        </CoreCard>

        <CoreCard title="유입 경로 (사람 방문)" note="어디서 들어왔나 — 검색·블로그 비중이 늘면 노출이 좋아지는 것. 왼쪽 숫자 7일 · 오른쪽 30일. 네이버 블로그·인스타 DM·스레드는 2026-12-25 이후 배포본부터 따로 센다(그 전 기록은 검색·SNS·기타)">
          {core?.visitSources ? core.visitSources.map((r) => (
            <Row key={r.source} label={SOURCE_LABELS[r.source] ?? r.source} cols={[r.last7, r.last30]} />
          )) : <FailedNote />}
          <p className="mt-2 border-t border-slate-100 pt-1.5 text-[12px] text-slate-500 dark:border-slate-800">첫 화면 (처음 열린 페이지)</p>
          {core?.visitLandings ? core.visitLandings.map((r) => (
            <Row key={r.landing} label={LANDING_LABELS[r.landing] ?? r.landing} cols={[r.last7, r.last30]} />
          )) : <FailedNote />}
          {core && <RecordingNote core={core} />}
          {core && core.recordedDays > 0 && core.recordedDays < 30 && (
            <p className="text-[12px] text-slate-500">
              7일{spanNote(7, core.recordedDays)} · 30일{spanNote(30, core.recordedDays)}
            </p>
          )}
        </CoreCard>

        <CoreCard title="제휴 클릭" note="숙소·eSIM·입장권·항공권 링크를 누른 수 — 수익의 입구(실제 예약은 각 제휴사 화면). 오늘 · 7일 · 30일">
          {!core?.affiliate ? <FailedNote /> : (() => { const affiliate = core.affiliate; return affiliate.totals.map((t) => (
            <details key={t.key} className="border-b border-slate-100 last:border-0 dark:border-slate-800">
              <summary className="cursor-pointer list-none">
                <Row label={`${AFFILIATE_LABELS[t.key] ?? t.key} ▾`} cols={[t.today, t.last7, t.last30]} />
              </summary>
              <div className="pb-1 pl-3">
                {affiliate.providers.filter((p) => p.key === t.key).length === 0 ? (
                  <p className="py-1 text-[11px] text-slate-500">클릭 없음</p>
                ) : (
                  affiliate.providers
                    .filter((p) => p.key === t.key)
                    .map((p) => <Row key={p.provider} label={p.provider} cols={[p.today, p.last7, p.last30]} />)
                )}
              </div>
            </details>
          )); })()}
        </CoreCard>

        {(["last7", "last30"] as const).map((w) => (
          <CoreCard key={w} title={`코스 → 내 일정 저장 퍼널 (${w === "last7" ? "7일" : "30일"}${spanNote(w === "last7" ? 7 : 30, core?.recordedDays ?? 0)}, 방문한 사람 수 기준(같은 브라우저는 1명))`} note="코스를 보고 내 일정으로 저장하기까지 단계별로 몇 명이 남는지 — %가 낮은 단계가 고칠 곳(앞 단계 대비)">
            {!core?.funnel ? <FailedNote /> : core.funnel[w].map((st) => (
              <Row key={st.key} label={FUNNEL_LABELS[st.key] ?? st.key} cols={[st.sessions, st.percentOfPrev == null ? "–" : `${st.percentOfPrev}%`]} />
            ))}
            {core?.funnel && w === "last30" && (
              <p className="mt-1.5 text-[12px] text-slate-500">
                {core.recordingStart ? `첫 단계(코스 페이지 방문)는 ${core.recordingStart}부터 기록돼, 그 전 기간은 %가 실제보다 높게 보일 수 있어요.` : "첫 단계 기록이 아직 없어요."}
              </p>
            )}
          </CoreCard>
        ))}

        <CoreCard title="Google 무료 사용량 (이번 달)" note={`무료 한도 대비 이번 달 사용량 — 80% 넘으면 주의. 다음 리셋 ${core?.google?.nextResetKst ?? "–"}`}>
          {!core?.google ? <FailedNote /> : core.google.items.map((g) => {
            const pct = g.count == null ? null : Math.round((g.count / g.freeLimit) * 100);
            const level = usageLevel(g.count, g.freeLimit);
            return (
              <div key={g.sku} className="py-1.5 text-[12.5px]">
                <div className="flex items-center justify-between gap-2">
                  <span className="min-w-0 flex-1 truncate text-slate-700 dark:text-slate-200">
                    {SKU_LABELS[g.sku] ?? g.sku} <span className="text-[10px] text-slate-400">{g.sku}</span>
                  </span>
                  <span className={`shrink-0 tabular-nums font-semibold ${USAGE_COLOR[level]}`}>
                    {USAGE_WORD[level]} · {g.count == null ? "–" : g.count.toLocaleString()} / {g.freeLimit.toLocaleString()} ({pct == null ? "–" : `${pct}%`})
                  </span>
                </div>
                <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800" role="img" aria-label={`${SKU_LABELS[g.sku] ?? g.sku} ${pct ?? 0}%`}>
                  <div className={`h-full rounded-full ${USAGE_BAR[level]}`} style={{ width: `${Math.min(100, pct ?? 0)}%` }} />
                </div>
              </div>
            );
          })}
        </CoreCard>
      </div>
    </section>
  );
}

/** 일별 신규가입 추이 — 별도 차트 라이브러리 없이 막대 높이로만 표시. */
function SignupTrendChart({ trend }: { trend: AdminStats["signupTrend"] }) {
  const max = Math.max(1, ...trend.map((t) => t.count));
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
      <p className="text-[12px] font-medium text-slate-500">최근 14일 가입 추이</p>
      <div className="mt-3 flex h-24 items-end gap-1">
        {trend.map((t) => (
          <div key={t.date} className="group relative flex-1">
            <div
              className="mx-auto w-full rounded-t bg-brand-600 transition-colors group-hover:bg-brand-700"
              style={{ height: `${Math.max(4, (t.count / max) * 96)}px` }}
            />
            <div className="pointer-events-none absolute -top-8 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-md bg-slate-900 px-1.5 py-0.5 text-[10px] text-white opacity-0 transition-opacity group-hover:opacity-100">
              {formatDate(t.date)} · {t.count}명
            </div>
          </div>
        ))}
      </div>
      <div className="mt-1.5 flex justify-between text-[10px] text-slate-500">
        <span>{formatDate(trend[0].date)}</span>
        <span>{formatDate(trend[trend.length - 1].date)}</span>
      </div>
    </div>
  );
}

/** 관리자 대시보드 — 가입 추이·활성 사용자·서비스 이용량을 한눈에. 루트 관리자는 "관리자 지정" 탭도 여기서 함께 다룬다. */
export default function AdminDashboardPage() {
  return (
    <Suspense fallback={<div className="min-h-full bg-slate-50 dark:bg-slate-950" />}>
      <AdminDashboardContent />
    </Suspense>
  );
}

function AdminDashboardContent() {
  const router = useRouter();
  const { data: session, status } = useSession();
  const [stats, setStats] = useState<AdminStats | null>(null);
  const [loading, setLoading] = useState(true);
  const searchParams = useSearchParams();
  const isRoot = isRootAdmin(session?.user?.email);
  const [tab, setTab] = useState<"dashboard" | "plans" | "users">(searchParams.get("tab") === "users" ? "users" : searchParams.get("tab") === "plans" ? "plans" : "dashboard");
  const isNonAdmin = status !== "loading" && !session?.user?.isAdmin;

  useEffect(() => {
    if (session?.user?.isAdmin) {
      fetchAdminStats()
        .then(setStats)
        .finally(() => setLoading(false));
    }
  }, [session?.user?.isAdmin]);

  // 관리자가 아니면 "접근 불가" 화면 대신 홈으로 돌려보낸다 — 링크를 우연히
  // 받은 일반 사용자(테스트해보라고 준 지인 등)에게는 막다른 안내 문구보다
  // 앱이 정상 동작하는 홈이 훨씬 자연스럽다.
  useEffect(() => {
    if (isNonAdmin) router.replace("/");
  }, [isNonAdmin, router]);

  if (isNonAdmin) {
    return <div className="min-h-full bg-slate-50 dark:bg-slate-950" />;
  }

  return (
    <div className="min-h-full bg-slate-50 px-4 pb-24 pt-6 dark:bg-slate-950 sm:px-6">
      <div className="mx-auto max-w-3xl">
        <AdminSubNav current={isRoot && tab !== "dashboard" ? tab : "dashboard"} />
        <h1 className="text-xl font-bold text-slate-900 dark:text-white">관리자 대시보드</h1>
        <p className="mt-0.5 text-[12.5px] text-slate-500">
          유입(가입)과 활성 사용자, 서비스 이용량을 확인할 수 있어요. 비로그인 방문 수는 대략적인 집계치예요(더
          정확한 수치는 Vercel Analytics에서 확인하실 수 있어요).
        </p>

        {isRoot && (
          <div className="mt-4 flex gap-1.5 rounded-xl bg-slate-100 p-1 dark:bg-slate-900">
            {(
              [
                ["dashboard", "대시보드"],
                ["plans", "사용자 계획"],
                ["users", "관리자 지정"],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                onClick={() => setTab(key)}
                className={`flex-1 rounded-lg py-2 text-[13px] font-semibold transition-colors ${
                  tab === key ? "bg-white text-slate-900 shadow-sm dark:bg-slate-800 dark:text-white" : "text-slate-500 hover:text-slate-700 dark:text-slate-400"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        )}

        {tab === "plans" && isRoot ? (
          <div className="mt-5">
            <AdminUserPlansSection />
          </div>
        ) : tab === "users" && isRoot ? (
          <div className="mt-5">
            <AdminUsersSection />
          </div>
        ) : loading || !stats ? (
          <p className="mt-10 text-center text-[13px] text-slate-500">불러오는 중…</p>
        ) : (
          <div className="mt-5 space-y-5">
            <CoreMetricsSection core={stats.core} errors={stats.coreErrors ?? []} />

            <AnnouncementForm />

            {/* 유입 — 가입자 수 */}
            <section>
              <h2 className="mb-2 text-[13px] font-semibold text-slate-500">유입 (가입자)</h2>
              <div className="grid grid-cols-3 gap-2.5">
                <StatCard label="오늘 신규가입" value={stats.newUsers.today} />
                <StatCard label="최근 7일" value={stats.newUsers.last7} />
                <StatCard label="최근 30일" value={stats.newUsers.last30} />
              </div>
              <div className="mt-2.5">
                <StatCard label="전체 가입자" value={stats.totalUsers} />
              </div>
              <div className="mt-2.5">
                <SignupTrendChart trend={stats.signupTrend} />
              </div>
            </section>

            {/* 활성 사용자 */}
            <section>
              <h2 className="mb-2 text-[13px] font-semibold text-slate-500">
                활성 사용자
                <span className="ml-1.5 font-normal text-slate-500">(대략 5분 단위로 집계돼요)</span>
              </h2>
              <p className="mb-2 text-[12px] text-slate-500">로그인한 사람 중 최근 들어온 수예요.</p>
              <div className="grid grid-cols-3 gap-2.5">
                <StatCard label="최근 24시간" value={stats.activeUsers.last1} />
                <StatCard label="최근 7일" value={stats.activeUsers.last7} />
                <StatCard label="최근 30일" value={stats.activeUsers.last30} />
              </div>
            </section>

            {/* 방문자 — 비로그인 상태로 앱을 연 횟수. 로그인 사용자는 위 활성 사용자에 이미 잡히므로 겹치지 않는다. */}
            <section>
              <details>
              <summary className="mb-2 cursor-pointer text-[13px] font-semibold text-slate-500">
                <span className="mb-2 text-[13px] font-semibold text-slate-500">
                앱 열기 횟수(예전 방식)</span>
                <span className="ml-1.5 font-normal text-slate-500">(비로그인·로봇 포함)</span>
              </summary>
              <p className="mb-2 text-[12px] text-slate-500">
                로그인하지 않고 앱을 연 횟수예요(검색 로봇도 섞여요). 위 &quot;사람 방문&quot;과 다른 숫자라 서로 달라도 정상이에요.
              </p>
              <div className="grid grid-cols-3 gap-2.5">
                <StatCard label="오늘" value={stats.anonymousVisits.today} />
                <StatCard label="최근 7일" value={stats.anonymousVisits.last7} />
                <StatCard label="최근 30일" value={stats.anonymousVisits.last30} />
              </div>
              </details>
            </section>

            {/* 서비스 이용량 */}
            <section>
              <h2 className="mb-2 text-[13px] font-semibold text-slate-500">서비스 이용량 (누적)</h2>
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                <StatCard label="저장된 계획" value={stats.engagement.savedPlans} />
                <StatCard label="여행 후기" value={stats.engagement.tripPosts} />
                <StatCard label="장소 리뷰" value={stats.engagement.reviews} />
                <StatCard label="메시지" value={stats.engagement.messages} />
                <StatCard label="트래블 메이트 연결" value={stats.engagement.mateConnections} />
              </div>
            </section>

            {/* 기능 사용 (#168) — 세션(익명 포함) 기준 핵심 기능 사용/재사용 지표 */}
            <section>
              <h2 className="mb-2 text-[13px] font-semibold text-slate-500">
                기능 사용
                <span className="ml-1.5 font-normal text-slate-500">(비로그인 포함, 방문한 사람 수 기준(같은 브라우저는 1명) · 최근 90일까지만 보관)</span>
              </h2>
              <p className="mb-2 text-[12px] text-slate-500">기능별로 몇 번 눌렸는지, 서로 다른 사람(같은 브라우저는 1명)이 몇 명인지 보여줘요.</p>
              <div className="divide-y divide-slate-100 rounded-2xl border border-slate-200 bg-white dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-900">
                {stats.featureEvents.map((f) => (
                  <div key={f.event} className={`flex items-center justify-between gap-3 px-4 py-2.5 ${CORE_METRIC_EVENTS.has(f.event) ? "opacity-60" : ""}`}>
                    <div className="min-w-0 flex-1">
                      <p className="break-keep text-[13px] font-medium text-slate-800 dark:text-slate-100">{LABELS[f.event] ?? "기타 기능"}</p>
                      {CORE_METRIC_EVENTS.has(f.event) && <p className="text-[12px] text-slate-500">(위 핵심 지표에 있음)</p>}
                    </div>
                    <div className="flex shrink-0 gap-4 text-right">
                      <div>
                        <p className="text-[13px] font-semibold tabular-nums text-slate-900 dark:text-white">{f.last7.toLocaleString()}</p>
                        <p className="text-[12px] text-slate-500">7일 · {f.uniqueSessions7.toLocaleString()}명</p>
                      </div>
                      <div>
                        <p className="text-[13px] font-semibold tabular-nums text-slate-900 dark:text-white">{f.last30.toLocaleString()}</p>
                        <p className="text-[12px] text-slate-500">30일 · {f.uniqueSessions30.toLocaleString()}명</p>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
              {(stats.courseThemes ?? []).length > 0 && (
                <div className="mt-2 divide-y divide-slate-100 rounded-2xl border border-slate-200 bg-white dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-900">
                  <p className="px-4 py-2 text-[12px] font-semibold text-slate-500">AI 코스 생성 — 테마별</p>
                  {(stats.courseThemes ?? []).map((t) => (
                    <div key={t.theme} className="flex items-center justify-between gap-3 px-4 py-2">
                      <p className="text-[13px] text-slate-800 dark:text-slate-100">{t.theme}</p>
                      <p className="text-[13px] tabular-nums text-slate-900 dark:text-white">
                        7일 {t.last7.toLocaleString()} · 30일 {t.last30.toLocaleString()}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* 빈 결과 검색어 — 콘텐츠/카테고리 보강 우선순위 파악용 */}
            {stats.emptySearchQueries.length > 0 && (
              <section>
                <h2 className="mb-2 text-[13px] font-semibold text-slate-500">
                  빈 결과 검색어 상위 10<span className="ml-1.5 font-normal text-slate-500">(최근 30일)</span>
                </h2>
                <div className="divide-y divide-slate-100 rounded-2xl border border-slate-200 bg-white dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-900">
                  {stats.emptySearchQueries.map((q) => (
                    <div key={q.query} className="flex items-center justify-between gap-3 px-4 py-2.5">
                      <p className="min-w-0 flex-1 truncate text-[13px] font-medium text-slate-800 dark:text-slate-100">{q.query}</p>
                      <p className="shrink-0 text-[12px] tabular-nums text-slate-500">{q.count.toLocaleString()}회</p>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {/* 최근 가입자 */}
            <section>
              <h2 className="mb-2 text-[13px] font-semibold text-slate-500">최근 가입한 사용자</h2>
              <div className="divide-y divide-slate-100 rounded-2xl border border-slate-200 bg-white dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-900">
                {stats.recentSignups.length === 0 ? (
                  <p className="px-4 py-6 text-center text-[13px] text-slate-500">아직 가입자가 없어요</p>
                ) : (
                  stats.recentSignups.map((u) => (
                    <div key={u.id} className="flex items-center gap-3 px-4 py-2.5">
                      {u.image ? (
                        // eslint-disable-next-line @next/next/no-img-element -- external OAuth avatar URL
                        <img src={u.image} alt="" className="h-8 w-8 shrink-0 rounded-full object-cover" />
                      ) : (
                        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-slate-100 text-[12px] font-semibold text-slate-500 dark:bg-slate-800">
                          {u.name.slice(0, 1)}
                        </div>
                      )}
                      <p className="min-w-0 flex-1 truncate text-[13px] font-medium text-slate-800 dark:text-slate-100">{u.name}</p>
                      <p className="shrink-0 text-[11px] tabular-nums text-slate-500">{formatDateTime(u.createdAt)}</p>
                    </div>
                  ))
                )}
              </div>
            </section>
          </div>
        )}
      </div>
    </div>
  );
}
