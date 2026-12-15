/** 본문만 — 독립 페이지(/privacy)와 ProfileSheet의 인앱 뷰어(LegalDocSheet)가 함께 쓴다.
 *
 * page.tsx와 별도 파일로 둔 이유(2026-08-24, "아고다 반려 진단 + 제휴 심사
 * 공통 요건" 4항 작업 중 발견) — LegalDocSheet.tsx(클라이언트 컴포넌트)가
 * 이 컴포넌트를 가져다 쓰는데, page.tsx에 `export const metadata`(서버
 * 전용)를 같이 두면 Next가 그 모듈 전체를 클라이언트 번들 경로로도
 * 끌고 가려다 빌드 에러를 낸다("attempting to export metadata from a
 * component marked with use client"). 본문을 여기로 분리해 page.tsx는
 * 서버 전용(메타데이터 + 레이아웃)으로만 남긴다.
 */
export function PrivacyBody() {
  return (
    <>
      <h1 className="text-2xl font-bold tracking-tight">개인정보처리방침</h1>
      <p className="mt-1 text-[12.5px] text-slate-500">시행일자: 2026년 12월 22일 (이전 방침: 2026년 7월 29일 시행)</p>

      {/* 2026-12-15 — Meta 앱(Tradule Auto DM) 게시 요건: 인스타그램 댓글·DM 자동 안내에 따른
          개인정보 처리를 방침에 반영. 제10항이 "시행일 7일 전 공지"를 정하고 있어 오늘(12-15)
          공지하고 시행일을 12-22로 둔다. */}
      <section className="mt-3 rounded-xl border border-slate-200 bg-white px-3.5 py-3 text-[12.5px] leading-relaxed text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300">
        <p className="font-semibold text-slate-900 dark:text-slate-100">개정 안내 — 2026년 12월 15일 공지, 2026년 12월 22일 시행</p>
        <p className="mt-1">
          운영자가 운영하는 인스타그램 계정의 댓글·다이렉트 메시지에 요청하신 링크를 자동으로 안내하는 기능이 추가되어,
          제1항(수집 항목)·제2항(처리 목적)·제3항(보유 기간)·제5항(처리 위탁 및 국외 이전)을 보완하고 제11항부터 제13항까지를
          새로 두었습니다. 국문 조항 뒤에는 같은 내용을 정리한 영문 요약(English Summary)을 함께 두었습니다.
        </p>
      </section>

      <div className="mt-6 space-y-7 text-[13.5px] leading-relaxed text-slate-700 dark:text-slate-300 [&_h2]:text-[15px] [&_h2]:font-bold [&_h2]:text-slate-900 dark:[&_h2]:text-slate-100 [&_ul]:mt-1.5 [&_ul]:list-disc [&_ul]:space-y-1 [&_ul]:pl-5 [&_table]:mt-2 [&_table]:w-full [&_table]:border-collapse [&_td]:border [&_td]:border-slate-200 [&_td]:px-2.5 [&_td]:py-1.5 dark:[&_td]:border-slate-700 [&_th]:border [&_th]:border-slate-200 [&_th]:bg-slate-100 [&_th]:px-2.5 [&_th]:py-1.5 [&_th]:text-left dark:[&_th]:border-slate-700 dark:[&_th]:bg-slate-800">
          <p>
            트레쥴(Tradule, 이하 &ldquo;서비스&rdquo;)은 개인정보 보호법 등 관련 법령을 준수하며, 이용자의 개인정보를 아래와 같이
            처리합니다.
          </p>

          <section>
            <h2>1. 수집하는 개인정보 항목 및 방법</h2>
            <table>
              <thead>
                <tr>
                  <th>구분</th>
                  <th>항목</th>
                  <th>수집 방법</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>필수</td>
                  <td>이메일 주소, 소셜 계정 식별자, 이름·프로필 사진(소셜 계정이 제공하는 경우)</td>
                  <td>Google·카카오·Apple 소셜 로그인 연동 시</td>
                </tr>
                <tr>
                  <td>필수</td>
                  <td>닉네임</td>
                  <td>가입 후 프로필 설정 시 이용자가 직접 입력</td>
                </tr>
                <tr>
                  <td>선택</td>
                  <td>프로필 사진(직접 업로드), 여행 계획·후기·사진 등 이용자가 작성한 콘텐츠</td>
                  <td>서비스 이용 중 이용자가 직접 입력·업로드</td>
                </tr>
                <tr>
                  <td>선택</td>
                  <td>실시간 위치정보(GPS 좌표)</td>
                  <td>이용자가 검색 화면에서 &ldquo;내 주변순&rdquo;을 직접 선택했을 때, 브라우저의 위치 권한 동의 후 1회성으로 수집</td>
                </tr>
                <tr>
                  <td>자동</td>
                  <td>접속 기록, 기기·브라우저 정보(서비스 제공·보안 목적의 최소한)</td>
                  <td>서비스 이용 과정에서 자동 생성</td>
                </tr>
                <tr>
                  <td>자동</td>
                  <td>익명 세션 식별자(임의로 생성된 문자열), 코스 생성·검색·계획 저장/공유 등 기능 이용 기록</td>
                  <td>서비스 이용 과정에서 브라우저에 자동 생성·저장</td>
                </tr>
                <tr>
                  <td>자동</td>
                  <td>현재 보고 있는 페이지 주소, 그 페이지에 있는 여행 예약 관련 외부 링크 목록, 클릭·방문 정보</td>
                  <td>외부 제휴 마케팅 플랫폼(Travelpayouts)이 제공하는 스크립트를 통해 페이지를 여는 즉시 자동 수집(쿠키·로컬 스토리지 사용 가능)</td>
                </tr>
                <tr>
                  <td>자동</td>
                  <td>숙소 예약 버튼 클릭 시점, 클릭한 숙소의 카테고리·화면 위치 등 이용 기록</td>
                  <td>이용자가 숙소 예약 버튼(트립닷컴 등 제휴 링크)을 클릭했을 때 서비스 자체 서버에 자동 생성</td>
                </tr>
                <tr>
                  <td>자동</td>
                  <td>
                    인스타그램 사용자명(핸들), 인스타그램 스코프 사용자 ID, 댓글·메시지 식별자, 요청 문의 텍스트(요청 유형 판별
                    후 즉시 파기), 응답 발송 시각·결과
                  </td>
                  <td>
                    운영자가 운영하는 인스타그램 계정(@tradule.official, @k.secret.sauce)에 이용자가 댓글이나 다이렉트 메시지로
                    링크·정보를 요청했을 때, Meta의 인스타그램 API를 통해 자동 수신
                  </td>
                </tr>
              </tbody>
            </table>
            <p className="mt-2">
              소셜 계정의 이름·이메일은 다른 이용자에게 공개되지 않으며, 공개 화면에는 이용자가 정한 닉네임만 표시됩니다.
            </p>
            <p className="mt-2">
              실시간 위치정보는 이용자가 &ldquo;내 주변순&rdquo; 정렬을 선택한 그 검색 요청에만 사용되며, 서버에 저장되거나
              로그로 남지 않습니다. 이 기능을 사용하지 않으면 위치정보는 전혀 수집되지 않으며, 그 밖의 지도·검색 결과에
              표시되는 장소의 위치는 구글·카카오 등 외부 지도 서비스가 제공하는 공개 정보를 그대로 보여주는 것입니다.
            </p>
            <p className="mt-2">
              익명 세션 식별자는 로그인 여부와 무관하게 브라우저에 저장되는 임의의 문자열로, 특정 개인을 식별할 수 없으며
              IP 주소는 별도로 저장되지 않습니다. 이는 어떤 기능이 얼마나 쓰이는지 파악해 서비스를 개선하는 목적에만
              쓰이며, 수집일로부터 최대 90일간 보관 후 자동 삭제됩니다.
            </p>
            <p className="mt-2">
              서비스는 제휴 마케팅(어필리에이트) 성과 측정을 위해 외부 업체 Travelpayouts의 추적 스크립트를 페이지에
              포함하고 있습니다. 이 스크립트는 서비스가 아닌 Travelpayouts가 직접 운영하며, 페이지를 여는 시점에(클릭
              여부와 무관하게) 현재 페이지 주소와 그 페이지 안의 여행 예약 관련 외부 링크 목록을 Travelpayouts
              서버로 전송하고, 쿠키 또는 브라우저 로컬 스토리지를 이용해 클릭·방문 정보를 수집할 수 있습니다. 수집되는
              정보의 구체적인 처리 방식은 Travelpayouts의 자체 개인정보처리방침을 따릅니다. 안드로이드 앱은 이 웹
              서비스를 그대로 담은 TWA(Trusted Web Activity) 구조라, 앱 안에서도 웹과 동일하게 동작합니다.
            </p>
            <p className="mt-2">
              또한 서비스는 숙소 예약 연결을 위해 외부 업체 트립닷컴(Trip.com)과 제휴하고 있습니다. 이용자가 숙소 예약
              버튼을 클릭하면 제휴 추적을 위한 식별자(Allianceid, SID)가 포함된 링크를 통해 트립닷컴 페이지로
              이동하며, 이 클릭 시점의 정보(어떤 숙소 카테고리·화면 위치에서 클릭했는지 등)는 서비스 자체 서버에도
              함께 기록되어 이용 통계 목적으로만 쓰입니다. 트립닷컴 페이지로 이동한 이후 트립닷컴이 수집하는 정보는
              서비스와 무관하며, 트립닷컴의 자체 개인정보처리방침을 따릅니다.
            </p>
          </section>

          <section>
            <h2>2. 개인정보의 처리 목적</h2>
            <ul>
              <li>회원 식별, 로그인 및 계정 관리</li>
              <li>여행 계획 저장·동기화, 후기 게시 등 서비스 핵심 기능 제공</li>
              <li>트래블메이트(팔로우)·알림 등 소셜 기능 제공</li>
              <li>서비스 안정성 확보, 부정 이용 방지 및 문의 대응</li>
              <li>익명 이용 통계 분석을 통한 서비스 개선(기능별 이용 현황 파악)</li>
              <li>인스타그램 댓글·다이렉트 메시지로 요청받은 여행 코스·레시피 링크 또는 안내를 1회 발송</li>
              <li>동일한 요청에 중복 발송하지 않기 위한 기록 관리, 수신 거부(발송 중단) 요청 처리</li>
            </ul>
          </section>

          <section>
            <h2>3. 보유 및 이용 기간</h2>
            <p className="mt-1.5">
              회원 탈퇴는 이메일 확인 후 14일의 유예기간을 거쳐 확정되며, 유예기간 중 취소하지 않으면 그 종료 시점에 계정 및
              개인정보를 지체 없이 파기합니다. 다만 관련 법령에 따라 보존이 필요한 경우(전자상거래 등에서의 소비자 보호에 관한
              법률에 따른 거래 기록 등)에는 해당 법령이 정한 기간 동안 보관합니다.
            </p>
            <p className="mt-2">
              인스타그램 연동으로 수집한 댓글·메시지 식별자와 발송 기록은 수집일로부터 30일간 보관 후 자동 삭제하며, 중복
              발송 방지를 위한 사용자 식별값(해시)은 90일간 보관 후 삭제합니다. 요청 문의의 원문 텍스트는 요청 유형을 판별하는
              즉시 파기하고 저장하지 않습니다.
            </p>
          </section>

          <section>
            <h2>4. 개인정보의 제3자 제공</h2>
            <p className="mt-1.5">
              이용자의 별도 동의가 있거나 법령에 근거가 있는 경우를 제외하고, 개인정보를 제3자에게 제공하지 않습니다.
            </p>
          </section>

          <section>
            <h2>5. 처리 위탁 및 국외 이전</h2>
            <p className="mt-1.5">서비스 제공을 위해 아래 업체에 개인정보 처리를 위탁하며, 데이터가 국외 서버에 저장될 수 있습니다.</p>
            <table>
              <thead>
                <tr>
                  <th>수탁 업체</th>
                  <th>위탁 업무</th>
                  <th>이전 국가</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>Vercel Inc.</td>
                  <td>서비스 호스팅, 파일(사진) 저장</td>
                  <td>미국 등</td>
                </tr>
                <tr>
                  <td>Supabase, Inc.</td>
                  <td>데이터베이스(Postgres) 저장</td>
                  <td>싱가포르</td>
                </tr>
                <tr>
                  <td>Google LLC / 카카오 / Apple Inc.</td>
                  <td>소셜 로그인 인증, 지도·장소 정보 제공</td>
                  <td>미국·대한민국</td>
                </tr>
                <tr>
                  <td>Travelpayouts</td>
                  <td>제휴 마케팅 성과 측정(클릭·방문 정보 수집)</td>
                  <td>해외</td>
                </tr>
                <tr>
                  <td>Trip.com</td>
                  <td>제휴 마케팅(숙소 예약 연결 및 성과 측정)</td>
                  <td>해외</td>
                </tr>
                <tr>
                  <td>Meta Platforms, Inc. (Instagram)</td>
                  <td>인스타그램 댓글·메시지 수신 및 발송(인스타그램 API)</td>
                  <td>미국 등</td>
                </tr>
              </tbody>
            </table>
          </section>

          <section>
            <h2>6. 이용자의 권리</h2>
            <ul>
              <li>이용자는 언제든지 자신의 개인정보를 조회·수정(프로필 설정)할 수 있습니다.</li>
              <li>
                이용자는 언제든지 프로필 설정 화면에서 직접 회원 탈퇴(계정·개인정보 삭제)를 신청할 수 있습니다. 이메일 확인
                후 14일의 유예기간 동안은 로그인하여 탈퇴를 취소할 수 있고, 유예기간이 지나면 영구 삭제됩니다.
              </li>
              <li>만 14세 미만 아동의 개인정보는 수집하지 않습니다.</li>
            </ul>
          </section>

          <section>
            <h2>7. 개인정보의 파기 절차 및 방법</h2>
            <p className="mt-1.5">
              회원 탈퇴는 이메일 확인 후 14일의 유예기간을 두며, 유예기간 중 이용자가 취소하지 않으면 그 종료 시점에
              전자적 파일 형태의 개인정보를 복구할 수 없는 방법으로 삭제합니다. 그 밖에 보유 기간이 경과하거나 처리
              목적이 달성된 개인정보도 같은 방법으로 지체 없이 삭제합니다.
            </p>
          </section>

          <section>
            <h2>8. 안전성 확보 조치</h2>
            <ul>
              <li>전송 구간 암호화(HTTPS) 및 접근 권한이 통제된 데이터베이스 사용</li>
              <li>업로드된 사진은 비공개 저장소에 보관하고 서비스 내 인증된 경로로만 제공</li>
            </ul>
          </section>

          <section>
            <h2>9. 개인정보 보호책임자 및 문의처</h2>
            <p className="mt-1.5">
              개인정보 처리에 관한 문의·불만·피해구제 요청은 아래로 연락해 주시기 바랍니다.
              <br />
              이메일: ldg1220@naver.com
            </p>
            <p className="mt-1.5">
              기타 개인정보 침해 신고·상담: 개인정보침해신고센터(privacy.kisa.or.kr, 국번없이 118)
            </p>
          </section>

          <section>
            <h2>10. 방침의 변경</h2>
            <p className="mt-1.5">
              이 방침의 내용이 변경되는 경우 시행일 7일 전부터 서비스 내 공지로 알립니다. 수집 항목·목적 등 중요한 변경은 필요한
              경우 다시 동의를 받습니다.
            </p>
          </section>

          <section>
            <h2>11. 인스타그램 연동(자동 댓글·다이렉트 메시지 안내)</h2>
            <p className="mt-1.5">
              ① 서비스는 운영자가 운영하는 인스타그램 계정(@tradule.official, @k.secret.sauce)의 댓글과 다이렉트 메시지에 대해,
              이용자가 특정 단어(예: 레시피, 코스, 링크)를 포함해 정보를 요청한 경우 요청한 링크 또는 안내를 <strong>1회</strong> 자동
              발송합니다.
            </p>
            <p className="mt-2">② 자동 발송되는 메시지에는 자동 안내임을 알리는 문구를 포함합니다.</p>
            <p className="mt-2">
              ③ 운영자는 이용자가 먼저 댓글이나 다이렉트 메시지를 보내지 않은 경우에는 메시지를 발송하지 않습니다.
            </p>
            <p className="mt-2">
              ④ 이용자가 다이렉트 메시지로 &ldquo;그만&rdquo;, &ldquo;수신거부&rdquo; 등을 보내거나 계정을 차단한 경우, 서비스는 해당 이용자에 대한
              자동 발송을 즉시 중단하고 이후 발송하지 않습니다.
            </p>
            <p className="mt-2">⑤ 자동 발송으로 수집되는 정보의 항목·목적·보관기간은 제1항부터 제3항에 따릅니다.</p>
          </section>

          <section>
            <h2>12. 자동화된 처리에 관한 안내</h2>
            <p className="mt-1.5">
              서비스의 인스타그램 응답은 사람이 아닌 프로그램이 자동으로 생성·발송합니다. 자동 응답으로 해결되지 않는 문의(제휴,
              환불, 권리침해 신고 등)는 운영자가 직접 확인하여 회신합니다. 이용자는 언제든지 자동 응답 대신 사람과의 상담을 요청할
              수 있습니다.
            </p>
          </section>

          <section>
            <h2>13. 인스타그램 데이터 삭제 요청 방법</h2>
            <p className="mt-1.5">
              이용자는 자신의 인스타그램 댓글·메시지 처리와 관련하여 수집된 정보의 열람·삭제를 요청할 수 있습니다. 요청 방법과
              처리 절차는{" "}
              <a href="/data-deletion" className="font-semibold text-slate-900 underline dark:text-slate-100">
                데이터 삭제 안내
              </a>
              (https://www.tradule.co.kr/data-deletion) 및 제9항의 문의처에서 안내하며, 요청을 받은 날로부터 지체 없이, 늦어도 10일
              이내에 삭제하고 결과를 회신합니다. 인스타그램 서비스 자체에 저장된 정보의 삭제는 인스타그램 앱의 설정(계정 센터 &gt;
              개인정보 및 보안)에서 직접 하실 수 있습니다.
            </p>
          </section>

          <section>
            <h2>14. English Summary — Instagram Integration</h2>
            <p className="mt-1.5">
              This is an English summary of Articles 1&ndash;3, 5 and 11&ndash;13 above. If the Korean text and this summary differ, the
              Korean text applies.
            </p>
            <h3 className="mt-3 text-[13.5px] font-semibold text-slate-900 dark:text-slate-100">What we collect</h3>
            <p className="mt-1">
              When you comment on a post or reel of our Instagram professional accounts (@tradule.official, @k.secret.sauce) or send us a
              Direct message asking for a link or guide, we receive through Meta&rsquo;s Instagram API: your Instagram username (handle), your
              Instagram-scoped user ID, the comment or message ID, the text of your request, and the time and result of our reply. The text
              of your request is used only to determine which link you asked for and is then discarded; we do not store it.
            </p>
            <h3 className="mt-3 text-[13.5px] font-semibold text-slate-900 dark:text-slate-100">Why we use it</h3>
            <p className="mt-1">
              To send you the link or guide you asked for, exactly once; to avoid sending you the same reply twice; and to stop messaging
              you if you ask us to.
            </p>
            <h3 className="mt-3 text-[13.5px] font-semibold text-slate-900 dark:text-slate-100">How long we keep it</h3>
            <p className="mt-1">
              Event and delivery records: 30 days, then automatically deleted. The hashed user identifier used to prevent duplicate
              replies: 90 days, then deleted. We do not sell or share this data with third parties. Meta Platforms, Inc. processes the
              Instagram messages on our behalf as the platform provider (servers in the United States and elsewhere); our own hosting is
              Vercel Inc. (United States) and Supabase, Inc. (Singapore).
            </p>
            <h3 className="mt-3 text-[13.5px] font-semibold text-slate-900 dark:text-slate-100">Automated replies</h3>
            <p className="mt-1">
              Replies sent through this integration are generated automatically by software. Every automated message states that it is
              automated. You may ask for a human at any time. If you reply &ldquo;stop&rdquo; (or &ldquo;그만&rdquo;), we stop messaging you immediately and
              permanently.
            </p>
            <h3 className="mt-3 text-[13.5px] font-semibold text-slate-900 dark:text-slate-100">Your choices and deletion</h3>
            <p className="mt-1">
              You can request access to or deletion of the data we hold about you at any time:{" "}
              <a href="/data-deletion" className="font-semibold text-slate-900 underline dark:text-slate-100">
                https://www.tradule.co.kr/data-deletion
              </a>{" "}
              or by email to ldg1220@naver.com. We delete the data and confirm to you within 10 days. To delete information held by
              Instagram itself, use your Instagram app settings (Accounts Center &gt; Privacy and security).
            </p>
            <h3 className="mt-3 text-[13.5px] font-semibold text-slate-900 dark:text-slate-100">Contact</h3>
            <p className="mt-1">
              Tradule (Business Registration No. 501-61-00993), Busan, Republic of Korea, email: ldg1220@naver.com
            </p>
          </section>

          <p className="border-t border-slate-200 pt-4 text-[12.5px] text-slate-500 dark:border-slate-800">
            데이터 삭제 안내:{" "}
            <a href="/data-deletion" className="underline">
              https://www.tradule.co.kr/data-deletion
            </a>
          </p>
      </div>
    </>
  );
}
