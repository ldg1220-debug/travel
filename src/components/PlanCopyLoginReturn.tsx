"use client";

import { useEffect, useRef } from "react";
import { useSession } from "next-auth/react";
import { trackFeatureEvent } from "@/lib/trackFeatureEvent";
import { COPY_LOGIN_MARK_KEY, PENDING_SHARED_COPY_KEY, buildLoginReturnProps, parsePendingSharedCopy, type PendingSharedCopy } from "@/lib/planCopyResume";

/**
 * 담아가기 때문에 로그인 버튼을 누른 뒤 돌아온 첫 화면에서 plan_copy_login_return 1건.
 * 이어가기 키는 PlannerBoard 가 세션이 잡히면 지우므로, 마운트 시점(세션 로딩 전)에 미리 읽어 둔다.
 * 개인정보 없음 — pendingFound / tokenMatch / path(쿼리 제외)만 남긴다. 화면에는 아무것도 그리지 않는다.
 */
export function PlanCopyLoginReturn() {
  const { status } = useSession();
  const snapshot = useRef<{ marked: boolean; pending: PendingSharedCopy | null } | null>(null);

  useEffect(() => {
    if (snapshot.current) return;
    try {
      snapshot.current = {
        marked: sessionStorage.getItem(COPY_LOGIN_MARK_KEY) !== null,
        pending: parsePendingSharedCopy(sessionStorage.getItem(PENDING_SHARED_COPY_KEY)),
      };
    } catch {
      snapshot.current = { marked: false, pending: null };
    }
  }, []);

  useEffect(() => {
    const snap = snapshot.current;
    if (status !== "authenticated" || !snap || !snap.marked) return;
    snap.marked = false;
    try {
      sessionStorage.removeItem(COPY_LOGIN_MARK_KEY);
    } catch {
      // 못 지워도 계측은 이미 1건으로 끝난다.
    }
    trackFeatureEvent("plan_copy_login_return", undefined, { ...buildLoginReturnProps(snap.pending, window.location.pathname), source: snap.pending?.source });
  }, [status]);

  return null;
}
