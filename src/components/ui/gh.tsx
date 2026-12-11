import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * 메뉴 공통 조각(2026-12-11 전체 메뉴 UI 일관성, 이슈 #669).
 * 색은 홈과 같은 gh-*·--sunset-gradient-strong 만 쓴다. 로직 없음 — 표시만.
 * 빈 상태는 기존 `EmptyStateCard` 를 그대로 쓴다.
 */

/** 버튼 — Primary 는 화면의 대표 행동 하나에만. 터치 영역 44px 이상. */
export const ghButtonBase =
  "gh-focus inline-flex min-h-11 items-center justify-center gap-2 rounded-full px-5 text-sm font-semibold transition-colors disabled:pointer-events-none disabled:opacity-50";
export const ghButtonPrimary = `${ghButtonBase} bg-[image:var(--sunset-gradient-strong)] text-white hover:brightness-110`;
export const ghButtonSecondary = `${ghButtonBase} border border-gh-line bg-white text-gh-ink hover:bg-gh-cream-deep dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800`;

/** 페이지 제목 — 글로벌 헤더가 아니라 본문 시작점에 둔다. 대표 CTA 는 오른쪽(`action`). */
export function PageHeading({
  title,
  description,
  action,
  className,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("mb-4 flex flex-wrap items-end justify-between gap-3", className)}>
      <div className="min-w-0">
        <h1 className="text-[length:clamp(1.5rem,2vw,2rem)] font-bold leading-tight text-gh-ink dark:text-slate-100">{title}</h1>
        {description && <p className="mt-1 text-sm text-gh-muted dark:text-slate-400">{description}</p>}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}

/** 검색 입력 껍데기 — 높이·테두리·포커스 공통. input 은 자식으로 넘긴다. */
export function SearchField({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={cn(
        "flex h-11 items-center gap-2 rounded-xl border border-gh-line bg-white px-3 focus-within:border-gh-plum focus-within:shadow-[var(--gh-focus-ring)] dark:border-slate-700 dark:bg-slate-900",
        className,
      )}
    >
      {children}
    </div>
  );
}

/** 필터 칩 — 선택 상태는 색 + 체크(✓) 로 함께 표시. */
export function FilterChip({
  selected,
  className,
  children,
  ...props
}: ComponentProps<"button"> & { selected?: boolean }) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      className={cn(
        "gh-focus inline-flex h-11 shrink-0 items-center gap-1 whitespace-nowrap rounded-full border px-4 text-[14px] transition-colors",
        selected
          ? "border-[#f3cdb9] bg-[#fde6da] font-bold text-gh-ink dark:border-orange-400/40 dark:bg-orange-500/20 dark:text-orange-100"
          : "border-gh-line bg-white font-medium text-gh-ink-2 hover:bg-gh-cream-deep dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300",
        className,
      )}
      {...props}
    >
      {children}
    </button>
  );
}

/** 카드 표면 — 장소·코스·후기·일정 카드 공통 경계·모서리·그림자. */
export function GhCard({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      className={cn(
        "rounded-2xl border border-gh-line bg-white shadow-[var(--gh-shadow-card)] dark:border-slate-800 dark:bg-slate-900",
        className,
      )}
      {...props}
    />
  );
}

/** 세그먼트 탭 클래스 — 활성은 색 + 하단 밑줄 대신 채움(색 외 표시: aria-selected). */
export function segmentTabClass(active: boolean): string {
  return cn(
    "gh-focus min-h-10 flex-1 rounded-full px-5 py-2 text-[14px] transition-colors sm:flex-none sm:px-7",
    active
      ? "bg-gh-cream-deep font-bold text-gh-ink shadow-[0_2px_8px_rgb(48_37_43/8%)] dark:bg-slate-700 dark:text-slate-100"
      : "font-medium text-gh-muted hover:text-gh-ink dark:text-slate-400 dark:hover:text-slate-200",
  );
}
export const segmentTabListClass = "mb-5 flex gap-1 rounded-full border border-gh-line bg-white p-1 sm:inline-flex dark:border-slate-700 dark:bg-slate-800";
