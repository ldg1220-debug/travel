// 브라우저 종류 분류 — 작업지시서 2026-12-18. UA 원문은 저장하지 않고 아래 분류값만 이벤트에 남긴다.
export type BrowserKind = "ios_safari" | "android_chrome" | "instagram_inapp" | "kakao_inapp" | "naver_inapp" | "desktop" | "other";

export function classifyBrowser(ua: string | null | undefined): BrowserKind {
  const s = ua ?? "";
  if (!s) return "other";
  // 인앱 브라우저는 OS 보다 먼저 — 인앱 UA 에도 iPhone/Android 문자열이 들어 있다.
  if (/Instagram/i.test(s)) return "instagram_inapp";
  if (/KAKAOTALK/i.test(s)) return "kakao_inapp";
  if (/NAVER\(inapp|NAVER\//i.test(s)) return "naver_inapp";
  const ios = /iPhone|iPad|iPod/i.test(s);
  if (ios) return /Safari/i.test(s) && !/CriOS|FxiOS|EdgiOS|OPiOS/i.test(s) ? "ios_safari" : "other";
  if (/Android/i.test(s)) return /Chrome\//i.test(s) && !/SamsungBrowser|Edg|OPR|Whale/i.test(s) ? "android_chrome" : "other";
  if (/Windows NT|Macintosh|X11; Linux|CrOS/i.test(s)) return "desktop";
  return "other";
}

export function currentBrowserKind(): BrowserKind {
  return typeof navigator === "undefined" ? "other" : classifyBrowser(navigator.userAgent);
}
