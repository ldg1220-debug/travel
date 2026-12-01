"use client";

import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useSession } from "next-auth/react";
import { fetchAdminStats, sendAnnouncement, type AdminStats } from "@/lib/api";
import { isRootAdmin } from "@/lib/server/rootAdmin";
import { usageLevel, type UsageLevel } from "@/lib/adminMetrics";
import { AdminSubNav } from "@/components/admin/AdminSubNav";
import { AdminUsersSection } from "@/components/admin/AdminUsersSection";
import { ANNOUNCEMENT_MAX_LENGTH } from "@/lib/announcement";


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

/** feature_events.event 값 → 대시보드에 보여줄 한글 라벨. src/lib/featureEvents.ts의 FEATURE_EVENT_NAMES와 반드시 같이 맞출 것. */
const FEATURE_EVENT_LABELS: Record<string, string> = {
  course_generate: "AI 코스 생성",
  course_reroll: "코스 리롤",
  course_save: "코스 적용(저장)",
  place_search: "장소 검색",
  plan_save: "계획 저장",
  plan_share: "계획 공유",
  home_hero_cta: "홈 히어로 CTA 클릭",
  site_visit: "사이트 방문",
  lodging_click: "숙소 링크 클릭",
  esim_click: "eSIM 링크 클릭",
  ticket_click: "입장권 링크 클릭",
  flight_click: "항공권 클릭",
};

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString("ko-KR", { month: "short", day: "numeric" });
}

function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString("ko-KR", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

function StatCard({ label, value, sub }: { label: string; value: number; sub?: string }) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
      <p className="text-[12px] font-medium text-slate-500">{label}</p>
      <p className="mt-1 text-2xl font-bold tabular-nums text-slate-900 dark:text-white">{value.toLocaleString()}</p>
      {sub && <p className="mt-0.5 text-[11px] text-slate-500">{sub}</p>}
    </div>
  );
}


const SOURCE_LABELS: Record<string, string> = { blog: "블로그", search: "검색", social: "SNS", direct: "직접", other: "기타" };
const LANDING_LABELS: Record<string, string> = { home: "홈", course: "코스", discover: "발견", planner: "플래너", other: "기타" };
const AFFILIATE_LABELS: Record<string, string> = { lodging_click: "숙소", esim_click: "eSIM", ticket_click: "입장권", flight_click: "항공권" };
const FUNNEL_LABELS: Record<string, string> = {
  course_visit: "코스 페이지 방문",
  course_page_cta_click: "내 일정 만들기 클릭",
  course_plan_view: "일정 보기",
  plan_copy_click: "담아가기 클릭",
  plan_copy_completed: "담아가기 완료",
};
const USAGE_COLOR: Record<UsageLevel, string> = { ok: "text-slate-900 dark:text-white", warn: "text-orange-500", danger: "text-rose-600" };

function CoreCard({ title, note, children }: { title: string; note?: string; children: React.ReactNode }) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
      <p className="text-[12px] font-medium text-slate-500">{title}</p>
      {note && <p className="mt-0.5 text-[11px] text-slate-500">{note}</p>}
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
function CoreMetricsSection({ core }: { core: NonNullable<AdminStats["core"]> }) {
  const max = Math.max(1, ...core.humanVisits.trend.map((t) => t.count));
  return (
    <section>
      <h2 className="mb-2 text-[13px] font-semibold text-slate-500">핵심 지표</h2>
      <div className="space-y-2.5">
        <CoreCard title="사람 방문 (로봇 제외)" note="세션당 하루 1회 · 자동 브라우저·검색 로봇 제외">
          <div className="grid grid-cols-3 gap-2.5">
            <StatCard label="오늘" value={core.humanVisits.totals.today} />
            <StatCard label="7일" value={core.humanVisits.totals.last7} />
            <StatCard label="30일" value={core.humanVisits.totals.last30} />
          </div>
          <div className="mt-3 flex h-20 items-end gap-1">
            {core.humanVisits.trend.map((t) => (
              <div key={t.date} className="flex-1" title={`${formatDate(t.date)} · ${t.count}`}>
                <div className="w-full rounded-t bg-brand-600" style={{ height: `${Math.max(3, (t.count / max) * 80)}px` }} />
              </div>
            ))}
          </div>
          <div className="mt-1 flex justify-between text-[10px] text-slate-500">
            <span>{formatDate(core.humanVisits.trend[0].date)}</span>
            <span>{formatDate(core.humanVisits.trend[core.humanVisits.trend.length - 1].date)}</span>
          </div>
        </CoreCard>

        <CoreCard title="유입 경로 (사람 방문)" note="7일 · 30일">
          {core.visitSources.map((r) => (
            <Row key={r.source} label={SOURCE_LABELS[r.source] ?? r.source} cols={[r.last7, r.last30]} />
          ))}
          <p className="mt-2 border-t border-slate-100 pt-1.5 text-[11px] text-slate-500 dark:border-slate-800">첫 화면</p>
          {core.visitLandings.map((r) => (
            <Row key={r.landing} label={LANDING_LABELS[r.landing] ?? r.landing} cols={[r.last7, r.last30]} />
          ))}
        </CoreCard>

        <CoreCard title="제휴 클릭" note="오늘 · 7일 · 30일 — 실제 수익은 Klook·Travelpayouts 관리 화면에서 확인">
          {core.affiliate.totals.map((t) => (
            <details key={t.key} className="border-b border-slate-100 last:border-0 dark:border-slate-800">
              <summary className="cursor-pointer list-none">
                <Row label={`${AFFILIATE_LABELS[t.key] ?? t.key} ▾`} cols={[t.today, t.last7, t.last30]} />
              </summary>
              <div className="pb-1 pl-3">
                {core.affiliate.providers.filter((p) => p.key === t.key).length === 0 ? (
                  <p className="py-1 text-[11px] text-slate-500">클릭 없음</p>
                ) : (
                  core.affiliate.providers
                    .filter((p) => p.key === t.key)
                    .map((p) => <Row key={p.provider} label={p.provider} cols={[p.today, p.last7, p.last30]} />)
                )}
              </div>
            </details>
          ))}
        </CoreCard>

        {(["last7", "last30"] as const).map((w) => (
          <CoreCard key={w} title={`코스 → 내 일정 저장 퍼널 (${w === "last7" ? "7일" : "30일"}, 세션 기준)`} note="단계별 세션 수 · 앞 단계 대비 %">
            {core.funnel[w].map((st) => (
              <Row key={st.key} label={FUNNEL_LABELS[st.key] ?? st.key} cols={[st.sessions, st.percentOfPrev == null ? "–" : `${st.percentOfPrev}%`]} />
            ))}
          </CoreCard>
        ))}

        <CoreCard title="Google 무료 사용량 (이번 달)" note={`다음 리셋 ${core.google.nextResetKst}`}>
          {core.google.items.map((g) => {
            const pct = g.count == null ? null : Math.round((g.count / g.freeLimit) * 100);
            return (
              <div key={g.sku} className="flex items-center justify-between gap-2 py-1 text-[12.5px]">
                <span className="min-w-0 flex-1 truncate text-slate-700 dark:text-slate-200">{g.sku}</span>
                <span className={`shrink-0 tabular-nums font-semibold ${USAGE_COLOR[usageLevel(g.count, g.freeLimit)]}`}>
                  {g.count == null ? "–" : g.count.toLocaleString()} / {g.freeLimit.toLocaleString()} ({pct == null ? "–" : `${pct}%`})
                </span>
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
  const [tab, setTab] = useState<"dashboard" | "users">(searchParams.get("tab") === "users" ? "users" : "dashboard");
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
        <AdminSubNav current={tab === "users" && isRoot ? "users" : "dashboard"} />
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

        {tab === "users" && isRoot ? (
          <div className="mt-5">
            <AdminUsersSection />
          </div>
        ) : loading || !stats ? (
          <p className="mt-10 text-center text-[13px] text-slate-500">불러오는 중…</p>
        ) : (
          <div className="mt-5 space-y-5">
            {stats.core && <CoreMetricsSection core={stats.core} />}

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
              <div className="grid grid-cols-3 gap-2.5">
                <StatCard label="최근 24시간" value={stats.activeUsers.last1} />
                <StatCard label="최근 7일" value={stats.activeUsers.last7} />
                <StatCard label="최근 30일" value={stats.activeUsers.last30} />
              </div>
            </section>

            {/* 방문자 — 비로그인 상태로 앱을 연 횟수. 로그인 사용자는 위 활성 사용자에 이미 잡히므로 겹치지 않는다. */}
            <section>
              <h2 className="mb-2 text-[13px] font-semibold text-slate-500">
                방문자
                <span className="ml-1.5 font-normal text-slate-500">(비로그인, 개인 식별 정보 없이 조회 수만 집계)</span>
              </h2>
              <div className="grid grid-cols-3 gap-2.5">
                <StatCard label="오늘" value={stats.anonymousVisits.today} />
                <StatCard label="최근 7일" value={stats.anonymousVisits.last7} />
                <StatCard label="최근 30일" value={stats.anonymousVisits.last30} />
              </div>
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
                <span className="ml-1.5 font-normal text-slate-500">(비로그인 포함 세션 기준, 최근 90일까지만 보관)</span>
              </h2>
              <div className="divide-y divide-slate-100 rounded-2xl border border-slate-200 bg-white dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-900">
                {stats.featureEvents.map((f) => (
                  <div key={f.event} className="flex items-center justify-between gap-3 px-4 py-2.5">
                    <p className="min-w-0 flex-1 truncate text-[13px] font-medium text-slate-800 dark:text-slate-100">
                      {FEATURE_EVENT_LABELS[f.event] ?? f.event}
                    </p>
                    <div className="flex shrink-0 gap-4 text-right">
                      <div>
                        <p className="text-[13px] font-semibold tabular-nums text-slate-900 dark:text-white">{f.last7.toLocaleString()}</p>
                        <p className="text-[10px] text-slate-500">7일 · 세션 {f.uniqueSessions7.toLocaleString()}</p>
                      </div>
                      <div>
                        <p className="text-[13px] font-semibold tabular-nums text-slate-900 dark:text-white">{f.last30.toLocaleString()}</p>
                        <p className="text-[10px] text-slate-500">30일 · 세션 {f.uniqueSessions30.toLocaleString()}</p>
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
