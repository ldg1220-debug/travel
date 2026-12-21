import Link from "next/link";
import type { ComponentProps } from "react";
import { CourseLinkPending } from "./CourseLinkPending";

/**
 * 코스 페이지(`/course/{지역}/{일수}`)로 가는 링크 전용.
 * Next.js `<Link>` 는 화면에 들어온 주소를 미리 불러오는데(prefetch), 그 응답을 만들 때
 * 코스 페이지의 generateMetadata 가 방문 카운터·getCourseBrief 를 실행해 "방문"으로 세어진다
 * (작업지시서 2026-12-21 course-link-prefetch). 그래서 항상 prefetch={false} 로 고정한다.
 * `<a href>` 는 그대로 렌더되므로 검색 로봇이 읽는 링크는 유지된다.
 * 눌렀을 때 이동이 끝날 때까지만 작은 진행 표시가 뜬다(CourseLinkPending, 자리 차지 없음).
 */
export default function CourseLink({ children, ...props }: Omit<ComponentProps<typeof Link>, "prefetch">) {
  return (
    <Link {...props} prefetch={false}>
      {children}
      <CourseLinkPending />
    </Link>
  );
}
