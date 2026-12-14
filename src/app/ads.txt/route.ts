import { adsTxtBody } from "@/lib/adsense";

/**
 * /ads.txt — 애드센스 승인 뒤 "google.com, pub-…, DIRECT, …" 한 줄을 내려준다.
 * 작업지시서(2026-12-14, "트레쥴 수익화·SEO 점검"): 이 파일이 없으면(2026-12-14
 * 실측 404) 일부 광고 수요가 게시자를 검증하지 못해 입찰에서 빠진다.
 *
 * env 가 비어 있으면 404 — 승인 전에 잘못된 게시자 ID 를 공개하지 않는다.
 * 파일(public/ads.txt) 대신 라우트로 두는 이유: 게시자 ID 를 코드에 박지 않고
 * 환경 변수 하나로 웹· ads.txt 를 같이 맞추기 위해서다.
 */
export const dynamic = "force-static";

export function GET() {
  const body = adsTxtBody();
  if (!body) return new Response("Not found", { status: 404 });
  return new Response(body, {
    headers: {
      "content-type": "text/plain; charset=utf-8",
      "cache-control": "public, max-age=3600",
    },
  });
}
