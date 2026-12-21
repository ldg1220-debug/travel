"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { navigateByDocumentIfNeeded, pushSafely } from "@/lib/documentNavigation";
import { useRouter } from "next/navigation";
import { useSession } from "next-auth/react";
import { ArrowRight, Calendar, Check, ChevronRight, Heart, MapPin, Plus, Search, Sparkles, X } from "lucide-react";
import { CordixIcon } from "@/components/icons/CordixIcon";
import { Input } from "@/components/ui/input";
import { useItineraryStore } from "@/store/itineraryStore";
import { ReviewThumb } from "@/components/ReviewThumb";
import { HeroCollage } from "./HeroCollage";
import { HERO_BUTTON_ROW_CLASS, HERO_PRIMARY_BTN_CLASS, HERO_SECONDARY_BTN_CLASS, HERO_METHOD_POINTS, HeroPlaceholder, HeroText, NewVisitorHeroText, pickLatestFeedPosts, shouldRenderLatestFeed } from "./HeroLayout";
import { INDEXED_COURSES } from "@/lib/indexedCourses";
import { COURSE_HUB_PATH, courseCanonicalPath } from "@/lib/coursePages";
import type { CourseDays } from "@/lib/server/courseBrief";
import { fetchFeed, fetchMyTripPosts, type FeedPost } from "@/lib/api";
import { formatDateLabel } from "@/lib/timeline";
import { suppressStaleActiveDateCorrection } from "@/lib/plannerSession";
import { activePlanCityLabel, classifyPlan, deriveTripStatus, hasCompletedTrip, ROUTE_OPTIMIZED_ONCE_KEY, type PlanBadge, type TripStatus } from "@/lib/tripStatus";
import { trackFeatureEvent } from "@/lib/trackFeatureEvent";
import { colorForId } from "@/lib/placeStyle";
import type { SavedPlan } from "@/lib/types";
import CourseLink from "@/components/CourseLink";

// ─────────────────────────────────────────────────────────────
// The global App Bar + BottomTabBar (탭바 도입, 2026-08-15 B안) already
// live in src/components/AppBar.tsx / BottomTabBar.tsx, rendered once by
// src/app/(app)/layout.tsx above every screen in this group — this page
// owns only the content below them, not another header/nav.
//
// 리디자인 Phase 1(docs/design/2026-08-redesign) — "안녕하세요 + 메뉴 5개"
// 였던 홈을 사용자 상태 기반으로 바꿨다. 메뉴 카드 5개는 완전히 뺐다.
// Phase 1~2 사이엔 정식 내비게이션이 없어 재방문 사용자용 임시
// QuickLinksRow(텍스트 바로가기 한 줄)를 잠깐 뒀었는데, 이제 정식 탭바/
// 데스크톱 인라인 메뉴가 들어왔으니(navTabs.ts) 제거했다. 온보딩(V3
// 웰컴→V2 취향퀴즈→V1 코치마크 전체 흐름)은 이번 PR 범위 밖(별도 PR로
// 진행하기로 합의) — "완전 신규" 히어로는 그 전까지 AI 코스/직접 계획
// 버튼 2개짜리 축약판으로만 처리한다.
export function HomePage({ popularSlot, courseCount }: { popularSlot?: ReactNode; /** 서버가 센 지금 열리는 코스 수 — 여권 스탬프와 인기 코스 버튼이 같은 숫자를 쓰게 한다(`publicCourseCounts`). */ courseCount?: number } = {}) {
  const isFirstVisit = useIsFirstVisit();
  const { data: session } = useSession();
  const router = useRouter();
  const [homeQuery, setHomeQuery] = useState("");
  const nickname = session?.user?.nickname;

  const submitHomeSearch = () => {
    const trimmed = homeQuery.trim();
    if (!trimmed) return;
    router.push(`/discover?q=${encodeURIComponent(trimmed)}`);
  };

  const search = (
    // 바로 검색어를 치면 /discover로 넘어가 그 검색을 이어서 실행(discover 의 ?q= 복원 로직).
    <form
      role="search"
      onSubmit={(e) => {
        e.preventDefault();
        submitHomeSearch();
      }}
      className="relative mt-6 max-w-[34rem]"
    >
      <Search size={18} aria-hidden="true" className="pointer-events-none absolute left-5 top-1/2 -translate-y-1/2 text-gh-muted" />
      <Input
        value={homeQuery}
        onChange={(e) => setHomeQuery(e.target.value)}
        placeholder="여행지, 맛집, 숙소를 검색해보세요"
        aria-label="여행지, 맛집, 숙소 검색"
        className="h-14 rounded-full border-gh-line bg-white pl-12 pr-16 text-[15px] shadow-[0_8px_24px_-14px_rgba(53,28,66,0.25)] dark:border-slate-800 dark:bg-slate-900"
      />
      <button
        type="submit"
        aria-label="검색"
        className="absolute right-1.5 top-1/2 inline-flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-[image:var(--sunset-gradient-strong)] text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gh-plum"
      >
        <ArrowRight size={18} aria-hidden="true" />
      </button>
    </form>
  );

  return (
    <div className="min-h-full bg-gh-cream bg-[radial-gradient(ellipse_70%_45%_at_85%_0%,#fde9ef_0%,transparent_70%),radial-gradient(ellipse_50%_35%_at_0%_0%,#fff3e5_0%,transparent_70%)] bg-no-repeat font-sans text-gh-ink dark:bg-slate-950 dark:bg-none dark:text-slate-100">
      <div className="mx-auto max-w-3xl px-4 pb-24 pt-6 sm:px-6 sm:pt-10 lg:max-w-5xl xl:max-w-6xl">
        <HomeHero nickname={nickname} search={search} courseCount={courseCount} />

        {/* 처음 온 방문자(저장된 계획 없음)에겐 4단계 안내 위(2026-12-07 popular-courses-design), 기존 사용자는 맨 아래(예전 순서). 한 곳에만 그린다. */}
        {isFirstVisit && popularSlot}
        <OnboardingStepper />
        <TripListSection />
        <LatestFeedSection />
        {!isFirstVisit && popularSlot}
      </div>
    </div>
  );
}

/** 히어로 아래 "빠른 목적지" — 실제 색인 코스 페이지로 바로 가는 링크(검색·지도 호출 없음). */
const QUICK_COURSES = INDEXED_COURSES.filter((c) => ["도쿄", "오사카", "다낭", "제주", "부산"].includes(c.region));
/** 여권 스탬프 수의 폴백 — 페이지가 서버에서 센 값(`publicCourseCounts` — 지금 열리는 코스)을 넘기지 않을 때만 쓴다(단독 렌더·테스트). */
const INDEXED_REGION_COUNT = new Set(INDEXED_COURSES.map((c) => c.region)).size;

function QuickCourseChips() {
  return (
    <nav aria-label="요즘 인기 여행지 코스" className="mt-5 flex flex-wrap items-center gap-2">
      <span className="mr-1 text-[13px] font-semibold text-gh-muted dark:text-slate-400">요즘 인기</span>
      {QUICK_COURSES.map((c) => (
        <CourseLink
          key={c.region}
          href={courseCanonicalPath(c.region, c.days as CourseDays)}
          className="inline-flex min-h-9 items-center gap-1 rounded-full border border-gh-line bg-white/80 px-3 text-[13px] font-semibold text-gh-ink transition-colors hover:border-gh-coral/50 hover:text-gh-plum focus-visible:outline-2 focus-visible:outline-gh-plum dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
        >
          <MapPin size={13} aria-hidden="true" className="text-gh-coral" />
          {c.region}
        </CourseLink>
      ))}
      <Link href={COURSE_HUB_PATH} className="inline-flex min-h-9 items-center gap-0.5 px-1 text-[13px] font-bold text-gh-ink underline-offset-4 hover:underline dark:text-slate-100">
        전체 보기 <ArrowRight size={13} aria-hidden="true" />
      </Link>
    </nav>
  );
}

/** 에디토리얼 띠 — 도시 수 대신 트레쥴 방식 3개(2026-12-14). 숫자는 실제 값(온보딩 4단계)만. */
function HeroStats() {
  return (
    <dl className="mt-8 flex flex-wrap items-baseline gap-x-8 gap-y-3 border-t border-gh-line pt-5 dark:border-slate-800">
      <dt className="sr-only">트레쥴 방식</dt>
      {HERO_METHOD_POINTS.map((point) => (
        <dd key={point} className="flex items-center gap-1.5 text-[14px] font-semibold text-gh-ink dark:text-slate-100">
          <Check size={14} aria-hidden="true" className="text-gh-coral" />
          {point}
        </dd>
      ))}
      <div className="flex items-baseline gap-2">
        <dt className="sr-only">일정 완성 단계</dt>
        <dd className="font-editorial text-[40px] leading-none text-gh-ink dark:text-slate-100">4</dd>
        <dd className="text-[13px] text-gh-muted dark:text-slate-400">단계면 일정 완성</dd>
      </div>
      <p className="ml-auto hidden font-editorial text-[18px] text-gh-plum sm:block dark:text-brand-300">“계획은 여기서, 설렘은 그대로.”</p>
    </dl>
  );
}

interface HeroActiveState {
  kind: "active";
  trip: TripStatus;
}
interface HeroReturningState {
  kind: "returning";
  lastPlan: SavedPlan;
}
interface HeroNewState {
  kind: "new";
}
type HeroState = HeroActiveState | HeroReturningState | HeroNewState;

/**
 * 홈 히어로의 3가지 사용자 상태 — 작업지시서 Phase 1(2-1). store는
 * localStorage에서 채워지므로 마운트 후에만 읽는다(hydration mismatch
 * 회피) — 마운트 전엔 null을 돌려주고, 호출부가 SSR과 동일한 자리표시자를
 * 보여준다.
 */
function useHeroState(): HeroState | null {
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setMounted(true), 0);
    return () => clearTimeout(t);
  }, []);

  const savedPlans = useItineraryStore((s) => s.savedPlans);
  const items = useItineraryStore((s) => s.items);
  const currentCity = useItineraryStore((s) => s.currentCity);
  const activePlanId = useItineraryStore((s) => s.activePlanId);
  const draft = useItineraryStore((s) => s.draft);

  if (!mounted) return null;

  // activePlanId가 있을 땐 savedPlans 쪽 후보(스냅샷 기반, 이미 안전함)만
  // 쓴다 — 라이브 top-level items/currentCity로 만드는 이 draft 후보는
  // 그 경우 중복이자 오염 경로라 아예 안 만든다(작업지시서 2026-08-26,
  // "탐색이 진행 중인 계획을 덮어쓰는 문제"). activePlanId가 없으면(진짜
  // draft) 도시만 activePlanCityLabel로 스냅샷을 우선해 탐색 오염을 피한다.
  const trip = activePlanId
    ? deriveTripStatus(savedPlans, [], "")
    : deriveTripStatus(savedPlans, items, activePlanCityLabel(savedPlans, activePlanId, draft, currentCity));
  if (trip) return { kind: "active", trip };

  if (hasCompletedTrip(savedPlans)) {
    const lastPlan = savedPlans
      .filter((p) => classifyPlan(p) === "completed")
      .sort((a, b) => b.savedAt - a.savedAt)[0];
    return { kind: "returning", lastPlan };
  }

  return { kind: "new" };
}

/**
 * 히어로 — 그라데이션 배경/스카이라인 삽화는 상태와 무관하게 고정, 안의
 * 텍스트·CTA만 사용자 상태에 따라 바뀐다. 각 CTA 클릭은 `home_hero_cta`로
 * 계측한다(#169 인프라 재사용) — 개편 전후 전환율을 비교하기 위함.
 */
function HomeHero({ nickname, search, courseCount }: { nickname?: string | null; search: ReactNode; courseCount?: number }) {
  const router = useRouter();
  const state = useHeroState();
  const setActiveDate = useItineraryStore((s) => s.setActiveDate);
  const loadPlan = useItineraryStore((s) => s.loadPlan);
  const startNewPlan = useItineraryStore((s) => s.startNewPlan);

  const fireCta = (target: string) => trackFeatureEvent("home_hero_cta", "home", { state: state?.kind ?? "loading", target });

  const goToPlan = (trip: TripStatus) => {
    fireCta("resume_plan");
    if (trip.planId) loadPlan(trip.planId);
    setActiveDate(trip.dayDate);
    suppressStaleActiveDateCorrection();
    pushSafely(router, "/planner");
  };
  const goToNewPlan = () => {
    fireCta("new_plan");
    startNewPlan();
    pushSafely(router, "/planner");
  };
  const goToCourse = () => {
    fireCta("ai_course");
    router.push("/course");
  };
  const goToDiscover = () => {
    fireCta("discover");
    router.push("/discover");
  };

  return (
    // Golden Hour Editorial 1단계(2026-12-08) — 비대칭 스플릿: 왼쪽 글·검색·버튼(55) / 오른쪽 사진 콜라주(45, PC 전용).
    <section className="mb-10 grid items-center gap-8 lg:mb-14 lg:grid-cols-[minmax(0,55fr)_minmax(0,45fr)] lg:gap-10">
      <div className="min-w-0">
        <p className="mb-5 inline-flex items-center gap-1.5 rounded-full border border-gh-line bg-white/80 px-3 py-1.5 text-[12.5px] font-semibold text-gh-ink-2 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300">
          <Sparkles size={13} aria-hidden="true" className="text-gh-coral" /> AI 여행 플래너 · 지도로 짜는 일정
        </p>

        {!state && <HeroPlaceholder nickname={nickname} />}

        {state?.kind === "active" && (
          <>
            <HeroText
              title={
                <>
                  {state.trip.city} 여행,
                  <br />
                  {state.trip.kind === "ongoing" ? (
                    <>
                      <span className="text-sunset">지금</span> 여행 중이에요
                    </>
                  ) : (
                    <>
                      <span className="text-sunset">{state.trip.daysUntil}일</span> 남았어요
                    </>
                  )}
                </>
              }
            >
              {nickname ? `${nickname}님, ` : ""}
              {state.trip.kind === "ongoing"
                ? `오늘, Day ${state.trip.dayNumber} 일정을 확인해보세요.`
                : `Day ${state.trip.dayNumber}을 마저 짜볼까요? 지금 ${state.trip.stopCount}곳 담겨 있어요.`}
            </HeroText>
            <div className={HERO_BUTTON_ROW_CLASS}>
              <button onClick={() => goToPlan(state.trip)} className={HERO_PRIMARY_BTN_CLASS}>
                {state.trip.kind === "ongoing" ? "오늘 일정 보기" : "이어서 짜기"} <ChevronRight size={16} aria-hidden="true" />
              </button>
              <button onClick={goToNewPlan} className={HERO_SECONDARY_BTN_CLASS}>
                새 여행 시작
              </button>
            </div>
          </>
        )}

        {state?.kind === "returning" && (
          <>
            {/* state.lastPlan은 savedPlans의 한 원소(스냅샷) — 전역 currentCity가 아니라 탐색 오염과 무관(2026-08-26). */}
            <HeroText
              title={
                <>
                  다음 여행은
                  <br />
                  <span className="text-sunset">어디로</span> 떠날까요?
                </>
              }
            >
              최근 여행: {state.lastPlan.currentCity || state.lastPlan.name} · {state.lastPlan.items.length}곳 다녀왔어요. 새 코스를 추천받거나 직접 짜보세요.
            </HeroText>
            {/* AI 코스가 주 버튼 — "new" 상태와 버튼 위계 통일(사용자 피드백). */}
            <div className={HERO_BUTTON_ROW_CLASS}>
              <button onClick={goToCourse} className={HERO_PRIMARY_BTN_CLASS}>
                <Sparkles size={15} aria-hidden="true" /> AI 코스 추천받기
              </button>
              <button onClick={goToNewPlan} className={HERO_SECONDARY_BTN_CLASS}>
                <MapPin size={15} aria-hidden="true" /> 직접 계획 짜기
              </button>
            </div>
          </>
        )}

        {state?.kind === "new" && (
          <>
            <NewVisitorHeroText nickname={nickname} />
            <div className={HERO_BUTTON_ROW_CLASS}>
              <button onClick={goToCourse} className={HERO_PRIMARY_BTN_CLASS}>
                <Sparkles size={15} aria-hidden="true" /> AI 코스 추천받기
              </button>
              <button onClick={goToDiscover} className={HERO_SECONDARY_BTN_CLASS}>
                <MapPin size={15} aria-hidden="true" /> 직접 계획 짜기
              </button>
            </div>
          </>
        )}

        {search}
        <QuickCourseChips />
        <HeroStats />
      </div>

      <HeroCollage courseCount={courseCount ?? INDEXED_REGION_COUNT} />
    </section>
  );
}

/** 마운트 뒤 저장된 계획이 0건인 처음 온 방문자인지. 마운트 전엔 false(SSR 은 기존 순서 — 크롤러용 링크는 어느 쪽이든 HTML 에 실린다). */
function useIsFirstVisit(): boolean {
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setMounted(true), 0);
    return () => clearTimeout(t);
  }, []);
  const savedPlans = useItineraryStore((s) => s.savedPlans);
  return mounted && savedPlans.length === 0;
}

const ONBOARDING_SEEN_KEY = "tradule_onboarding_seen";

interface OnboardingStep {
  n: 1 | 2 | 3 | 4;
  title: string;
  desc: string;
  icon: "search" | "pin" | "trip-route" | "suitcase";
  done: boolean;
}

/**
 * 4단계 온보딩 스테퍼 — 작업지시서 Phase 1(2-2). "저장된 여행 0건인
 * 사용자에게만" 노출(savedPlans.length===0) — 하나라도 저장하면(4단계
 * 완료) 이 조건 자체가 거짓이 되어 자동으로 사라진다(별도 "완료 시 제거"
 * 로직 불필요). 진행 상태는 서버 저장 없이 store(로그인 시 서버 동기화되는
 * savedPlans/items)와 localStorage(3단계, ROUTE_OPTIMIZED_ONCE_KEY) 조합만
 * 으로 판단한다. 아무 단계도 안 했으면 4칸 전부, 하나라도 진행됐으면
 * "다음 할 일" 한 줄로 접는다.
 */
function OnboardingStepper() {
  const [mounted, setMounted] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [routeOptimizedOnce, setRouteOptimizedOnce] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => {
      setDismissed(localStorage.getItem(ONBOARDING_SEEN_KEY) === "1");
      setRouteOptimizedOnce(localStorage.getItem(ROUTE_OPTIMIZED_ONCE_KEY) === "1");
      setMounted(true);
    }, 0);
    return () => clearTimeout(t);
  }, []);

  const savedPlans = useItineraryStore((s) => s.savedPlans);
  const items = useItineraryStore((s) => s.items);
  const savedPlaces = useItineraryStore((s) => s.savedPlaces);

  if (!mounted || dismissed || savedPlans.length > 0) return null;

  const steps: OnboardingStep[] = [
    { n: 1, title: "어디로 갈지 검색", desc: "도시·맛집·명소 무엇이든", icon: "search", done: items.length > 0 || savedPlaces.length > 0 },
    { n: 2, title: "일정에 추가", desc: "지도에 하나씩 담기", icon: "pin", done: items.length > 0 },
    { n: 3, title: "동선 자동 정리", desc: "트레쥴이 순서를 짜줌", icon: "trip-route", done: routeOptimizedOnce },
    { n: 4, title: "저장하고 떠나기", desc: "여행 중에도 이어보기", icon: "suitcase", done: false /* savedPlans>0이면 이 컴포넌트 자체가 안 뜬다 */ },
  ];
  const anyDone = steps.some((s) => s.done);
  const nextStep = steps.find((s) => !s.done) ?? steps[steps.length - 1];

  const dismiss = () => {
    localStorage.setItem(ONBOARDING_SEEN_KEY, "1");
    setDismissed(true);
  };

  if (anyDone) {
    // 진행 중 — 설명은 이제 필요 없으니 한 줄로 접어서 다음 할 일만 상기시킨다.
    return (
      <section className="mb-5 flex items-center gap-2 rounded-full sm:mb-8 border border-brand-100 bg-brand-50/70 px-4 py-2 dark:border-brand-600/20 dark:bg-brand-600/10">
        <CordixIcon name={nextStep.icon} size={14} className="shrink-0 text-brand-600" />
        <p className="min-w-0 flex-1 truncate text-[12.5px] font-medium text-brand-700 dark:text-brand-400">
          다음 할 일: <b>{nextStep.title}</b> — {nextStep.desc}
        </p>
        <button onClick={dismiss} aria-label="안내 닫기" className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-brand-500 hover:bg-white/70 dark:hover:bg-slate-800">
          <X size={12} />
        </button>
      </section>
    );
  }

  return (
    <section className="mb-5 sm:mb-8">
      <div className="mb-2 sm:mb-2.5 flex items-center gap-2">
        <Sparkles size={15} className="shrink-0 text-brand-600" />
        <p className="text-[13px] font-bold text-slate-700 dark:text-slate-200">Tradule 처음이신가요?</p>
        <p className="text-[12px] text-slate-600 dark:text-slate-400">4단계로 첫 여행 계획을 완성해요</p>
        <button onClick={dismiss} aria-label="안내 닫기" className="relative ml-auto flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-slate-600 before:absolute before:-inset-2.5 before:content-[''] hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800">
          <X size={13} />
        </button>
      </div>
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        {steps.map((s) => (
          <div
            key={s.n}
            className={`rounded-2xl border p-2.5 sm:p-3.5 ${s.n === nextStep.n ? "border-brand-200 bg-brand-50 shadow-sm dark:border-brand-600/30 dark:bg-brand-600/10" : "border-slate-200/70 bg-white dark:border-slate-800 dark:bg-slate-900"}`}
          >
            <div
              className={`flex h-6 w-6 items-center justify-center rounded-lg text-[11px] font-bold ${
                s.done
                  ? "bg-success-500 text-white"
                  : s.n === nextStep.n
                    ? "bg-gradient-to-br from-brand-600 to-brand-pink-600 text-white"
                    : "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400"
              }`}
            >
              {s.done ? <Check size={13} /> : s.n}
            </div>
            <p className="mt-1.5 text-[13px] font-bold tracking-tight text-slate-900 dark:text-slate-100">{s.title}</p>
            <p className="mt-0.5 text-[11px] leading-relaxed text-slate-600 dark:text-slate-400">{s.desc}</p>
          </div>
        ))}
      </div>
    </section>
  );
}

const PLAN_BADGE: Record<PlanBadge, { label: string; className: string }> = {
  ongoing: { label: "진행 중", className: "bg-brand-600 text-white" },
  upcoming: { label: "예정", className: "bg-brand-50 text-brand-700 dark:bg-brand-600/15 dark:text-brand-400" },
  completed: { label: "완료", className: "bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400" },
  draft: { label: "초안", className: "bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400" },
};

/** 저장된 계획 하나의 상태 배지 — 작업지시서 2-4의 StatusPill. */
function PlanStatusPill({ status }: { status: PlanBadge }) {
  const { label, className } = PLAN_BADGE[status];
  return <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${className}`}>{label}</span>;
}

/** 저장된 계획 카드의 커버 — 계획에 연결된 후기에 올린 사진(coverSrc)이 있으면 그걸 쓰고,
 * 없으면 계획 id로 해시한 고정 색 + 워터마크 아이콘. 제목·도시로 Google 사진을 검색하지
 * 않는다(작업지시서 2026-11-22 ④ — 엉뚱한 사진·방문마다 과금). */
function PlanCover({ plan, coverSrc }: { plan: SavedPlan; coverSrc?: string }) {
  const [failed, setFailed] = useState(false);
  if (!coverSrc || failed) {
    return (
      <div className="flex h-full w-full items-center justify-center" style={{ backgroundColor: colorForId(plan.id) }}>
        <CordixIcon name="suitcase" size={28} stroke="#fff" className="opacity-50" />
      </div>
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element -- 사용자가 올린 후기 사진(/api/blob/…)
    <img src={coverSrc} alt="" loading="lazy" onError={() => setFailed(true)} className="h-full w-full object-cover" />
  );
}

/**
 * "내 여행" — 예전 아무 데이터도 없을 때의 시작 CTA와, 진행 중인 초안/관심
 * 장소 타일은 그대로 두되, 가운데의 "저장된 계획: N개" 집계 타일을 실제
 * 계획 목록(커버+상태배지+날짜·스팟 수)으로 바꿨다 — 작업지시서 2-4. store
 * 값은 localStorage에서 오므로 hydration mismatch를 피하기 위해 마운트
 * 후에만 읽는다.
 */
function TripListSection() {
  const router = useRouter();
  const { data: session } = useSession();
  const userId = session?.user?.id;
  const [mounted, setMounted] = useState(false);
  // 계획에 연결된 후기의 첫 사진 — 커버로 쓴다(없으면 아이콘). Google 사진 검색은 하지 않는다.
  const [coverByItineraryId, setCoverByItineraryId] = useState<Map<number, string>>(new Map());
  useEffect(() => {
    let cancelled = false;
    fetchMyTripPosts().then((posts) => {
      if (cancelled) return;
      setCoverByItineraryId(new Map(posts.filter((p) => p.itineraryId != null && p.images.length > 0).map((p) => [p.itineraryId as number, p.images[0]])));
    });
    return () => {
      cancelled = true;
    };
  }, [userId]);
  useEffect(() => {
    const t = setTimeout(() => setMounted(true), 0);
    return () => clearTimeout(t);
  }, []);

  const items = useItineraryStore((s) => s.items);
  const currentCity = useItineraryStore((s) => s.currentCity);
  const activePlanId = useItineraryStore((s) => s.activePlanId);
  const draft = useItineraryStore((s) => s.draft);
  const savedPlans = useItineraryStore((s) => s.savedPlans);
  const savedPlaces = useItineraryStore((s) => s.savedPlaces);
  const setActiveDate = useItineraryStore((s) => s.setActiveDate);
  const startNewPlan = useItineraryStore((s) => s.startNewPlan);
  const loadPlan = useItineraryStore((s) => s.loadPlan);

  if (!mounted) return null;

  // 라이브 top-level currentCity를 그대로 쓰지 않는다 — DiscoverClient의
  // "그냥 둘러보기"가 그 필드에 조건 없이 쓰기를 해서, 그대로 읽으면
  // 탐색만 했는데 이 카드가 바뀐 것처럼 보이는 증상이 재현된다(작업지시서
  // 2026-08-26, "탐색이 진행 중인 계획을 덮어쓰는 문제").
  const currentPlanCity = activePlanCityLabel(savedPlans, activePlanId, draft, currentCity);
  const hasAnything = items.length > 0 || savedPlans.length > 0 || savedPlaces.length > 0;
  const earliestItemDate = items.length > 0 ? items.slice().sort((a, b) => a.date.localeCompare(b.date))[0].date : null;
  const VISIBLE_PLANS = 4;
  const visiblePlans = savedPlans.slice(0, VISIBLE_PLANS);

  const openPlan = (plan: SavedPlan) => {
    loadPlan(plan.id);
    pushSafely(router, "/planner");
  };

  return (
    <section>
      <div className="mb-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-slate-100 text-brand-600 dark:bg-slate-800">
            <CordixIcon name="trip-route" size={17} />
          </span>
          <h2 className="text-xl font-bold tracking-tight">내 여행</h2>
        </div>
        {hasAnything && (
          <button
            onClick={() => {
              startNewPlan();
              pushSafely(router, "/planner");
            }}
            className="flex shrink-0 items-center gap-1 rounded-full bg-brand-700 px-3 py-1.5 text-[12.5px] font-semibold text-white transition-colors hover:bg-brand-800"
          >
            <Plus size={13} /> 새 계획
          </button>
        )}
      </div>

      {hasAnything ? (
        <div className="space-y-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {/* 진행 중인 계획(초안) — 이어서 하기 */}
            <Link
              href="/planner"
              onClick={(e) => {
                if (earliestItemDate) {
                  setActiveDate(earliestItemDate);
                  suppressStaleActiveDateCorrection();
                }
                navigateByDocumentIfNeeded(e, "/planner");
              }}
              className="group rounded-3xl border border-slate-200/70 bg-white p-4 shadow-sm transition-all hover:-translate-y-0.5 hover:shadow-lg dark:border-slate-800 dark:bg-slate-900"
            >
              <p className="flex items-center gap-1.5 text-[12px] font-semibold text-brand-600">
                <Calendar size={13} /> 진행 중인 계획
              </p>
              <p className="mt-1.5 truncate text-lg font-bold">{items.length > 0 ? currentPlanCity : "새 여행"}</p>
              <p className="mt-0.5 text-[12px] text-slate-500 dark:text-slate-400">
                {items.length > 0 ? `일정 ${items.length}곳 · 이어서 계획하기` : "타임라인이 비어있어요"}
              </p>
              <span className="mt-3 flex items-center gap-0.5 text-[12.5px] font-semibold text-brand-700 group-hover:text-brand-800">
                플래너 열기 <ChevronRight size={14} />
              </span>
            </Link>

            {/* 관심 장소 */}
            <Link
              href="/saved-places"
              className="group rounded-3xl border border-slate-200/70 bg-white p-4 shadow-sm transition-all hover:-translate-y-0.5 hover:shadow-lg dark:border-slate-800 dark:bg-slate-900"
            >
              <p className="flex items-center gap-1.5 text-[12px] font-semibold text-rose-500">
                <Heart size={13} /> 관심 장소
              </p>
              <p className="mt-1.5 text-lg font-bold">{savedPlaces.length}곳</p>
              <p className="mt-0.5 truncate text-[12px] text-slate-500 dark:text-slate-400">
                {savedPlaces.length > 0 ? savedPlaces.map((p) => p.name).slice(0, 2).join(" · ") : "마음에 드는 곳을 찜해보세요"}
              </p>
              <span className="mt-3 flex items-center gap-0.5 text-[12.5px] font-semibold text-rose-600 group-hover:text-rose-700">
                보관함 열기 <ChevronRight size={14} />
              </span>
            </Link>
          </div>

          {savedPlans.length > 0 && (
            <div>
              <div className="mb-2 flex items-center justify-between">
                <p className="flex items-center gap-1.5 text-[12px] font-semibold text-success-600">
                  <CordixIcon name="suitcase" size={13} /> 저장된 계획 {savedPlans.length}개
                </p>
                {savedPlans.length > VISIBLE_PLANS && (
                  <Link href="/scrapbook" className="inline-flex min-h-11 items-center text-[12px] font-semibold text-brand-600 hover:text-brand-800">
                    전체 보기
                  </Link>
                )}
              </div>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {visiblePlans.map((plan) => {
                  const badge = classifyPlan(plan);
                  const dates = plan.items.map((i) => i.date).sort();
                  return (
                    <button key={plan.id} onClick={() => openPlan(plan)} className="group overflow-hidden rounded-2xl border border-slate-200/70 bg-white text-left shadow-sm transition-all hover:-translate-y-0.5 hover:shadow-lg dark:border-slate-800 dark:bg-slate-900">
                      <div className="relative h-20">
                        <PlanCover plan={plan} coverSrc={plan.remoteId != null ? coverByItineraryId.get(plan.remoteId) : undefined} />
                        <div className="absolute right-1.5 top-1.5">
                          <PlanStatusPill status={badge} />
                        </div>
                      </div>
                      <div className="px-2.5 py-2">
                        <p className="truncate text-[13px] font-bold text-slate-900 dark:text-slate-100">{plan.name}</p>
                        <p className="mt-0.5 truncate text-[11px] text-slate-500">
                          {dates.length > 0 ? `${formatDateLabel(dates[0])} · ${plan.items.length}곳` : "일정 없음"}
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      ) : (
        /* 아직 아무 데이터도 없는 첫 방문 — 시작 CTA */
        <Link
          href="/discover"
          className="group flex items-center gap-4 rounded-3xl border border-dashed border-slate-300 bg-white/60 p-6 transition-all hover:-translate-y-0.5 hover:border-brand-400 hover:shadow-lg dark:border-slate-700 dark:bg-slate-900/60"
        >
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-brand-600 to-brand-pink-600 text-white shadow-sm">
            <CordixIcon name="trip-route" size={22} stroke="#fff" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[15px] font-bold">아직 계획 중인 여행이 없어요</span>
            <span className="block text-[12.5px] text-slate-500 dark:text-slate-400">여행 계획짜기에서 장소를 찾아 첫 일정을 만들어보세요</span>
          </span>
          <ChevronRight size={18} className="shrink-0 text-slate-300 transition-colors group-hover:text-brand-600" />
        </Link>
      )}
    </section>
  );
}

/**
 * "최신 여행 후기" — 홈 하단 미리보기. 진짜 친구/팔로우 관계는 아직 없어서
 * (추후 별도 기능으로 예정) 지금은 전체 공개 피드의 최신 글 몇 개를 보여
 * 주고, "더 보기"는 지역/장소로 검색할 수 있는 /feed로 보낸다.
 */
function LatestFeedSection() {
  const [posts, setPosts] = useState<FeedPost[] | null>(null);

  useEffect(() => {
    fetchFeed(1, 12).then((data) => setPosts(data.posts));
  }, []);

  // 불러오는 중(null)·0건 모두 자리를 차지하지 않는다(CLS 방지) — 결과가 있을 때만 그린다.
  if (posts === null || !shouldRenderLatestFeed(posts)) return null;
  // 같은 작성자 글은 1건까지만. 작성자가 1명뿐이면 "최신"이라 부르지 않는다(2026-12-14).
  const { picked, authorCount } = pickLatestFeedPosts(posts, 4);

  return (
    <section className="mt-10">
      <div className="mb-3 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-slate-100 text-brand-600 dark:bg-slate-800">
            <CordixIcon name="feed-announce" size={17} />
          </span>
          <h2 className="text-xl font-bold tracking-tight">{authorCount > 1 ? "최신 여행 후기" : "여행 후기"}</h2>
        </div>
        <Link href="/feed" className="flex min-h-11 shrink-0 items-center gap-0.5 text-[12.5px] font-semibold text-brand-600 hover:text-brand-800">
          더 보기 <ChevronRight size={14} />
        </Link>
      </div>

      {(
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {picked.map((post) => (
            <Link
              key={post.id}
              href={`/trip/${post.id}`}
              onClick={(e) => navigateByDocumentIfNeeded(e, `/trip/${post.id}`)}
              className="group flex items-center gap-3 rounded-2xl border border-slate-200/70 bg-white p-3 shadow-sm transition-all hover:-translate-y-0.5 hover:shadow-lg dark:border-slate-800 dark:bg-slate-900"
            >
              {post.images[0] ? (
                <ReviewThumb src={post.images[0]} size={64} className="h-16 w-16 shrink-0 rounded-xl object-cover" />
              ) : (
                <span className="flex h-16 w-16 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-brand-500 to-brand-pink-500 text-white">
                  <CordixIcon name="feed-announce" size={18} stroke="#fff" />
                </span>
              )}
              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-1.5 text-[11.5px] font-medium text-slate-500">
                  {post.authorImage ? (
                    <ReviewThumb src={post.authorImage} size={16} className="h-4 w-4 shrink-0 rounded-full object-cover" />
                  ) : (
                    <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-brand-500 to-brand-pink-500 text-[9px] font-bold text-white">
                      {(post.authorName ?? "여").trim().charAt(0)}
                    </span>
                  )}
                  <span className="truncate">
                    {post.authorName ?? "여행자"}
                    {post.tripTitle && ` · ${post.tripTitle}`}
                  </span>
                </p>
                <p className="mt-0.5 truncate text-[14px] font-bold text-slate-900 dark:text-slate-100">{post.title}</p>
                <p className="mt-0.5 truncate text-[12px] text-slate-500 dark:text-slate-400">{formatDateLabel(post.createdAt.slice(0, 10))}</p>
              </div>
            </Link>
          ))}
        </div>
      )}
    </section>
  );
}
