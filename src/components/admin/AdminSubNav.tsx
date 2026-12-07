"use client";

import Link from "next/link";
import { useSession } from "next-auth/react";
import { isRootAdmin } from "@/lib/server/rootAdmin";

/** 관리자 화면 상단 링크 줄 — 대시보드 · 신고 관리 · 사용자 계획·관리자 지정(루트 관리자만). */
export function AdminSubNav({ current }: { current: "dashboard" | "reports" | "plans" | "users" }) {
  const { data: session } = useSession();
  const items = [
    { key: "dashboard", label: "대시보드", href: "/admin" },
    { key: "reports", label: "신고 관리", href: "/admin/reports" },
    ...(isRootAdmin(session?.user?.email)
      ? [
          { key: "plans", label: "사용자 계획", href: "/admin?tab=plans" },
          { key: "users", label: "관리자 지정", href: "/admin?tab=users" },
        ]
      : []),
  ] as const;
  return (
    <nav aria-label="관리자 메뉴" className="mb-4 flex gap-1.5 text-[12.5px] font-semibold">
      {items.map((it) => (
        <Link
          key={it.key}
          href={it.href}
          aria-current={it.key === current ? "page" : undefined}
          className={`whitespace-nowrap rounded-full px-3 py-1.5 transition-colors ${
            it.key === current
              ? "bg-slate-900 text-white dark:bg-white dark:text-slate-900"
              : "bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300"
          }`}
        >
          {it.label}
        </Link>
      ))}
    </nav>
  );
}
