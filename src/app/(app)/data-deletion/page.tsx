import type { Metadata } from "next";

/**
 * 데이터 삭제 안내 — Meta(페이스북·인스타그램) 앱 등록의 `사용자 데이터 삭제` URL.
 * 로그인 없이 열려야 하고, Meta 심사자가 영문으로도 읽을 수 있어야 해서
 * 국문·영문을 한 화면에 함께 둔다.
 *
 * 2026-12-15 — Meta 앱 「Tradule Auto DM」(App ID 1035461175630177) 게시 요건으로
 * 신설. 이 URL이 404면 게시 단계에서 막힌다(Meta 앱 대시보드 > 기본 설정 >
 * 사용자 데이터 삭제). 인스타그램 댓글·다이렉트 메시지 자동 안내에서 처리하는
 * 정보의 삭제 절차만 다루며, 트레쥴 계정 자체의 탈퇴는 /delete-account(Google
 * Play용 계정 삭제 안내)와 앱 안 프로필 화면이 담당한다 — 두 안내가 섞이지
 * 않도록 이 페이지에서는 계정 탈퇴 절차를 반복하지 않고 링크로만 안내한다.
 *
 * 본문을 별도 Body 컴포넌트로 나누지 않은 이유: /privacy·/terms는 ProfileSheet의
 * 인앱 뷰어(LegalDocSheet)가 본문을 가져다 쓰지만 이 문서는 그 뷰어에 들어가지
 * 않는다. 나중에 뷰어에 넣게 되면 그때 같은 방식으로 분리할 것.
 */

export const metadata: Metadata = {
  title: "데이터 삭제 안내",
  description:
    "트레쥴(Tradule)의 인스타그램 댓글·다이렉트 메시지 자동 안내에서 처리하는 정보의 삭제 요청 방법과 처리 절차를 안내합니다. / Data deletion instructions.",
  alternates: { canonical: "/data-deletion" },
};

export default function DataDeletionPage() {
  return (
    <div className="min-h-full bg-slate-50 font-sans text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      <div className="mx-auto max-w-2xl px-5 pb-24 pt-8">
        <h1 className="text-2xl font-bold tracking-tight">데이터 삭제 안내</h1>
        <p className="mt-1 text-[12.5px] text-slate-500">
          Data Deletion Instructions · 시행일자: 2026년 12월 22일 (공지 2026년 12월 15일)
        </p>

        <div className="mt-6 space-y-7 text-[13.5px] leading-relaxed text-slate-700 dark:text-slate-300 [&_h2]:text-[15px] [&_h2]:font-bold [&_h2]:text-slate-900 dark:[&_h2]:text-slate-100 [&_ul]:mt-1.5 [&_ul]:list-disc [&_ul]:space-y-1 [&_ul]:pl-5 [&_ol]:mt-1.5 [&_ol]:list-decimal [&_ol]:space-y-1 [&_ol]:pl-5">
          <section>
            <h2>어떤 정보를 처리하나요</h2>
            <p className="mt-1.5">
              트레쥴은 인스타그램 계정(@tradule.official, @k.secret.sauce)의 댓글·다이렉트 메시지로 요청받은 링크를 자동으로
              안내하기 위해 다음 정보를 처리합니다. 요청 문의의 원문 텍스트는 요청 유형을 판별하는 즉시 파기하며 저장하지 않습니다.
            </p>
            <ul>
              <li>인스타그램 사용자명(핸들)</li>
              <li>인스타그램 스코프 사용자 ID(중복 발송 방지용 해시 포함)</li>
              <li>댓글·메시지 식별자</li>
              <li>응답 발송 시각과 결과</li>
            </ul>
          </section>

          <section>
            <h2>삭제 요청 방법 — 아래 중 하나</h2>
            <ol>
              <li>
                인스타그램에서 @tradule.official 또는 @k.secret.sauce 로 다이렉트 메시지에 &ldquo;삭제 요청&rdquo;이라고 보냅니다.
              </li>
              <li>
                이메일:{" "}
                <a href="mailto:ldg1220@naver.com?subject=%EB%8D%B0%EC%9D%B4%ED%84%B0%20%EC%82%AD%EC%A0%9C%20%EC%9A%94%EC%B2%AD" className="font-semibold text-slate-900 underline dark:text-slate-100">
                  ldg1220@naver.com
                </a>{" "}
                (제목: 데이터 삭제 요청) — 본인 확인을 위해 인스타그램 사용자명(@아이디)을 함께 적어 주세요.
              </li>
              <li>
                서비스 문의:{" "}
                <a href="/about" className="font-semibold text-slate-900 underline dark:text-slate-100">
                  운영자·문의 안내(/about)
                </a>
                에 적힌 문의처
              </li>
            </ol>
          </section>

          <section>
            <h2>처리 절차</h2>
            <ul>
              <li>접수 후 본인 확인을 위해 인스타그램 계정으로 확인 메시지를 1회 보낼 수 있습니다.</li>
              <li>확인 후 지체 없이, 늦어도 10일 이내에 해당 정보를 삭제합니다.</li>
              <li>삭제 완료 여부를 요청하신 경로로 회신합니다.</li>
              <li>법령상 보존 의무가 있는 정보는 해당 기간 동안만 보관합니다.</li>
            </ul>
          </section>

          <section>
            <h2>참고</h2>
            <ul>
              <li>
                인스타그램 자체에 저장된 정보(댓글, 메시지, 계정 정보)는 트레쥴이 삭제할 수 없습니다. 인스타그램 앱 &gt; 계정 센터
                &gt; 개인정보 및 보안 에서 직접 삭제하세요.
              </li>
              <li>자동 발송 중단만 원하시는 경우 &ldquo;그만&rdquo; 이라고 DM을 보내시면 즉시 중단됩니다.</li>
              <li>
                트레쥴 계정과 여행 계획·후기 등 서비스 이용 데이터의 삭제(회원 탈퇴)는{" "}
                <a href="/delete-account" className="font-semibold text-slate-900 underline dark:text-slate-100">
                  계정 삭제 안내
                </a>
                를 참고해 주세요.
              </li>
            </ul>
          </section>

          <section className="border-t border-slate-200 pt-6 dark:border-slate-800">
            <h2>Data Deletion Instructions (English)</h2>
            <p className="mt-1.5">
              Tradule operates automated replies to comments and Direct messages on its own Instagram accounts
              (@tradule.official, @k.secret.sauce). For that purpose we process your Instagram username, Instagram-scoped user
              ID, comment or message ID, and the time and result of our reply. We do not store the text of your request.
            </p>
            <p className="mt-3 font-semibold text-slate-900 dark:text-slate-100">How to request deletion (any one of these)</p>
            <ol>
              <li>Send a Direct message containing &ldquo;delete my data&rdquo; to @tradule.official or @k.secret.sauce.</li>
              <li>
                Email ldg1220@naver.com with the subject &ldquo;Data Deletion Request&rdquo; and include your Instagram username.
              </li>
              <li>Use the contact details on https://www.tradule.co.kr/about.</li>
            </ol>
            <p className="mt-3 font-semibold text-slate-900 dark:text-slate-100">What happens next</p>
            <ul>
              <li>We may send you one confirmation message through Instagram to verify the account.</li>
              <li>We delete the data without undue delay and no later than 10 days after verification.</li>
              <li>We reply to you confirming the deletion.</li>
              <li>Information that we must keep by law is retained only for the period required.</li>
            </ul>
            <p className="mt-3">
              Please note: information stored by Instagram itself (your comments, messages and account data) cannot be deleted by
              Tradule. You can delete it in the Instagram app (Accounts Center &gt; Privacy and security).
            </p>
            <p className="mt-3">
              Business: Tradule, Business Registration No. 501-61-00993, Busan, Republic of Korea. Contact: ldg1220@naver.com
            </p>
          </section>

          <p className="border-t border-slate-200 pt-4 text-[12.5px] text-slate-500 dark:border-slate-800">
            관련 문서:{" "}
            <a href="/privacy" className="underline">
              개인정보처리방침
            </a>{" "}
            ·{" "}
            <a href="/terms" className="underline">
              이용약관
            </a>
          </p>
        </div>
      </div>
    </div>
  );
}
