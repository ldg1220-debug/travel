import type { SpecialOffer } from "@/lib/server/flightPrices";
import { activePromoCodes, PROMO_CODES } from "@/lib/promoCodes";
import { FlightSpecialLink } from "@/components/FlightSpecialLink";
import CourseLink from "@/components/CourseLink";

const md = (iso: string) => `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}`;

/** /course/all — "이번 주 항공 특가(참고)"(없으면 숨김) + 제휴사 할인 코드(promoCodes.json 에 유효 항목이 있을 때만). 서버 렌더. */
export function FlightSpecialSection({ offers }: { offers: SpecialOffer[] }) {
  const promos = activePromoCodes(PROMO_CODES);
  if (offers.length === 0 && promos.length === 0) return null;
  return (
    <>
      {offers.length > 0 && (
        <section aria-label="이번 주 항공 특가(참고)" className="mt-8">
          <h2 className="text-[15px] font-bold text-slate-900 dark:text-slate-100">이번 주 항공 특가(참고)</h2>
          <p className="mt-1 text-[11.5px] text-slate-500">인천 출발 · 참고 가격, 실제 가격은 예매 화면에서 확인 · 제휴 링크로 수수료가 지급될 수 있어요.</p>
          <ul className="mt-3 space-y-2">
            {offers.map((o) => (
              <li key={o.city} className="flex items-center justify-between gap-3 rounded-2xl border border-slate-200 px-3 py-2 dark:border-slate-700">
                <div className="min-w-0 text-[13px]">
                  {o.courseHref ? (
                    <CourseLink href={o.courseHref} className="font-semibold text-slate-900 hover:underline dark:text-slate-100">{o.city} 코스</CourseLink>
                  ) : (
                    <span className="font-semibold">{o.city}</span>
                  )}
                  <span className="ml-2 text-slate-700 dark:text-slate-300">{o.price.toLocaleString("ko-KR")}원~</span>
                  {o.departDate && <span className="ml-2 text-[12px] text-slate-500">{md(o.departDate)} 출발</span>}
                </div>
                <FlightSpecialLink url={o.url} city={o.city} />
              </li>
            ))}
          </ul>
        </section>
      )}
      {promos.length > 0 && (
        <section aria-label="제휴사 할인 코드" className="mt-6">
          <h2 className="text-[15px] font-bold text-slate-900 dark:text-slate-100">제휴사 할인 코드</h2>
          <ul className="mt-3 space-y-2">
            {promos.map((p) => (
              <li key={`${p.brand}-${p.code}`} className="rounded-2xl border border-slate-200 px-3 py-2 text-[13px] dark:border-slate-700">
                <a href={p.url} target="_blank" rel="sponsored nofollow noopener noreferrer" className="font-semibold text-brand-700 hover:underline dark:text-brand-400">{p.brand}</a>
                <span className="ml-2 rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[12px] dark:bg-slate-800">{p.code}</span>
                <p className="mt-0.5 text-[12px] text-slate-600 dark:text-slate-300">{p.description} · ~{p.expiresAt.slice(0, 10)}까지</p>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
