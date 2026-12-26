import { describe, expect, it } from "vitest";
import { formatKoreanDisplay, hasHangul, knownKoreanName, needsKoreanName, stripNameTail, stripForeignParen, stripDomesticTail } from "./placeDisplayName";
import { pickRepresentativeSpots } from "./coursePages";
import type { CourseBriefSpot } from "./server/courseBrief";

const spot = (o: Partial<CourseBriefSpot>): CourseBriefSpot => ({ name: "x", category: "관광지", lat: 0, lng: 0, order: 1, day: 1, toNextMinutes: null, toNextMode: null, ...o }) as CourseBriefSpot;

describe("표시 이름 (작업지시서 2026-11-22)", () => {
  it("한글 유무 판정", () => {
    expect(hasHangul("鄰聖苑")).toBe(false);
    expect(hasHangul("5·4광장 (五四广场)")).toBe(true);
    expect(needsKoreanName("鄰聖苑")).toBe(true);
    expect(needsKoreanName("1234")).toBe(false);
  });
  it("' - ' 뒤 설명을 자른다", () => {
    expect(stripNameTail("Blue Wave Island Adventures - Island Hopping in Mactan Cebu")).toBe("Blue Wave Island Adventures");
    expect(stripNameTail("Awakening Cafe Tokyo - Shibuya")).toBe("Awakening Cafe Tokyo");
    expect(stripNameTail("Coca-Cola Store")).toBe("Coca-Cola Store");
    expect(stripNameTail("A - Long Tail")).toBe("A - Long Tail");
    expect(stripNameTail("다낭 맛집 한식당ㅣ독도(dokdo)")).toBe("독도");
    expect(stripNameTail("국제시장 다낭 맛집ㅣKOREAN BBQㅣNhà hàng Chợ Hàn Quốc")).toBe("국제시장");
    expect(stripNameTail("Blue Wave | Best Restaurant")).toBe("Blue Wave");
    expect(stripNameTail("OO 치킨")).toBe("OO 치킨");
    expect(stripNameTail("다낭 맛집ㅣ추천")).toBe("다낭");
  });
  it("한글 표기만(원문 병기 없음)", () => {
    expect(formatKoreanDisplay("5·4광장", "五四广场")).toBe("5·4광장");
    expect(formatKoreanDisplay("올리브 키친", "Olive Kitchen")).toBe("올리브 키친");
    expect(formatKoreanDisplay("훙68", "Hung68")).toBe("훙68");
    expect(formatKoreanDisplay("가", "Olive Kitchen")).toBe("Olive Kitchen");
    expect(formatKoreanDisplay(undefined, "五四广场")).toBe("五四广场");
  });
  it("대표 장소 — 명소 카테고리만, 투어업체·조합·식당·한글 없는 이름 제외", () => {
    const spots = [
      spot({ name: "Blue Wave Island Adventures", order: 1 }),
      spot({ name: "쓰루하시 상점가 진흥조합 쓰루신", order: 2 }),
      spot({ name: "분보남보 박프엉", category: "음식점", order: 3 }),
      spot({ name: "鄰聖苑", order: 4 }),
      spot({ name: "산토니뇨 성당", category: "사원·성당", order: 5 }),
      spot({ name: "세부 투어 센터", order: 6 }),
      spot({ name: "마젤란 크로스", category: "명소/유적", order: 7 }),
    ];
    expect(pickRepresentativeSpots(spots, 3)).toEqual(["산토니뇨 성당", "마젤란 크로스"]);
  });
});

describe("한글 이름 뒤 한자·가나 꼬리 (작업지시서 2026-11-28)", () => {
  it("실제 이름 4건", () => {
    expect(stripNameTail("탕롱황성(昇龍皇城)")).toBe("탕롱황성");
    expect(stripNameTail("인성원 (鄰聖苑)")).toBe("인성원");
    expect(stripNameTail("성수동석갈비 聖水洞韓式豬排 seongsudong stone grilled pork")).toBe("성수동석갈비");
    expect(stripNameTail("한국요리 돈키호테 (韓国料理 豚キホーテ)")).toBe("한국요리 돈키호테");
  });
  it("건드리지 않는 이름", () => {
    expect(stripNameTail("문묘(반미에우)")).toBe("문묘(반미에우)");
    expect(stripNameTail("36거리(구시가지)")).toBe("36거리(구시가지)");
    expect(stripNameTail("5·4광장 (五四广场)")).toBe("5·4광장");
    expect(stripNameTail("Coca-Cola")).toBe("Coca-Cola");
    expect(stripNameTail("Hoan Kiem Lake")).toBe("Hoan Kiem Lake");
    expect(stripNameTail("鄰聖苑")).toBe("鄰聖苑");
    expect(stripNameTail("豚キホーテ (Donki)")).toBe("豚キホーテ (Donki)");
  });
  it("정리 결과가 2글자 이상", () => {
    expect(stripNameTail("오사카 (大阪)")).toBe("오사카");
    expect(stripNameTail("가 (大阪)")).toBe("가 (大阪)");
  });
});


describe("한글 이름 뒤 괄호 없는 라틴 꼬리 (작업지시서 2026-11-29)", () => {
  it("떼는 것 4건", () => {
    expect(stripNameTail("세부호핑 더마크크루즈 THE MARK CRUISE")).toBe("세부호핑 더마크크루즈");
    expect(stripNameTail("세부 스파인 spa in massage")).toBe("세부 스파인");
    expect(stripNameTail("용궁리 김치마을( 세부.막탄)YONGGUNGRI CHICKEN MAUEL")).toBe("용궁리 김치마을");
    expect(stripNameTail("굽고 GUPGO Korea BBQ Restaurant")).toBe("굽고");
  });
  it("유지 5건 + 원어 괄호는 이제 뗀다(2026-12-02)", () => {
    expect(stripNameTail("카가와 잇푸쿠 칸다 (Kagawa Ippuku Kanda)")).toBe("카가와 잇푸쿠 칸다");
    expect(stripNameTail("하노이 기찻길(Nguyễn Thái Học)")).toBe("하노이 기찻길");
    expect(stripNameTail("HanCook 한국식당")).toBe("HanCook 한국식당");
    expect(stripNameTail("SKY100 홍콩 전망대")).toBe("SKY100 홍콩 전망대");
    expect(stripNameTail("카페 Onion")).toBe("카페 Onion");
    expect(stripNameTail("타이베이101 전망대")).toBe("타이베이101 전망대");
    expect(stripNameTail("36거리(구시가지)")).toBe("36거리(구시가지)");
  });
});

describe("stripForeignParen — 원어 괄호 병기 (작업지시서 2026-12-02)", () => {
  it.each([
    ["홍 호아이스 레스토랑 (Hong Hoai's Restaurant)", "홍 호아이스 레스토랑"],
    ["하노이 기찻길(Nguyễn Thái Học)", "하노이 기찻길"],
    ["루포스 커피 (RUFOUS COFFEE)", "루포스 커피"],
    ["인성원 (鄰聖苑)", "인성원"],
    ["문문 푸드 다안공원점 (Moon Moon Food Da’an Park Shop)", "문문 푸드 다안공원점"],
    ["세부 힐링 수 스파/마사지 (Cebu Healing Soo Spa/Massage)", "세부 힐링 수 스파/마사지"],
    ["디 패밀리 파크 (D' Family Park)", "디 패밀리 파크"],
    ["훙68 (Hung68)", "훙68"],
    ["독도(dokdo)", "독도"],
    ["올리브 키친 (Olive Kitchen)", "올리브 키친"],
  ])("%s → %s", (input, out) => {
    expect(stripForeignParen(input)).toBe(out);
    expect(stripNameTail(input)).toBe(out);
  });
  it("퍼 삭 하노이 (Phố Sách Hà Nội) — 괄호는 떼고, 잘못된 음역은 stripNameTail 에서 바로잡는다(2026-12-21)", () => {
    expect(stripForeignParen("퍼 삭 하노이 (Phố Sách Hà Nội)")).toBe("퍼 삭 하노이");
    expect(stripNameTail("퍼 삭 하노이 (Phố Sách Hà Nội)")).toBe("하노이 책거리");
  });
  it("코렌 비비큐 바 명단 → 명단 바베큐바 (국내 한글 이름도 같은 바로잡기, 2026-12-27)", () => {
    expect(stripNameTail("코렌 비비큐 바 명단")).toBe("명단 바베큐바");
  });
  it("3D 아트 인 파래다이스 뮤지엄 - 다낭 (3D Art in Paradise Museum)", () => {
    expect(stripNameTail("3D 아트 인 파래다이스 뮤지엄 - 다낭 (3D Art in Paradise Museum)")).toBe("3D 아트 인 파래다이스 뮤지엄");
  });
  it("한글 괄호·한글 없는 이름·짧은 이름은 그대로", () => {
    expect(stripNameTail("아룬 사원(왓 아룬)")).toBe("아룬 사원(왓 아룬)");
    expect(stripNameTail("36거리(구시가지)")).toBe("36거리(구시가지)");
    expect(stripNameTail("못꼿 사원(일주사)")).toBe("못꼿 사원(일주사)");
    expect(stripForeignParen("Blue Cafe (Hanoi)")).toBe("Blue Cafe (Hanoi)");
    expect(stripForeignParen("가 (Ga)")).toBe("가 (Ga)");
  });
});

describe("국내 이름 지점·관광지 꼬리 (작업지시서 2026-12-02)", () => {
  it("꼬리를 뗀다", () => {
    expect(stripNameTail("꼬막한상 기장본점")).toBe("꼬막한상");
    expect(stripNameTail("하누가물애 경주본점")).toBe("하누가물애");
    expect(stripNameTail("더애월 저지점")).toBe("더애월");
    expect(stripNameTail("성산을본갈치조림구이제주성산일출봉점")).toBe("성산을본갈치조림구이");
    expect(stripNameTail("쇠소깍관광지")).toBe("쇠소깍");
  });
  it("오탐은 그대로", () => {
    for (const n of ["도화당", "서귀집", "넝쿨집", "정점", "전망점", "동궁과 월지", "경주 월정교", "롯데월드 어드벤처 부산", "관광지", "성산일출봉점", "제주점", "맛있는 전망점"]) {
      expect(stripNameTail(n)).toBe(n);
    }
  });
});

describe("이름 규칙 3건 (지시서 2026-12-21)", () => {
  it.each([
    ["퍼 삭 하노이 (Phố Sách Hà Nội)", "하노이 책거리"],
    ["퍼 삭 하노이", "하노이 책거리"],
    ["忠誠號蚵仔煎 충성호 굴전", "충성호 굴전"],
    ["오후의 어부(The Afternoon Fisherman) l 제주도 서귀포", "오후의 어부"],
    ["오후의 어부 I 제주 서귀포", "오후의 어부"],
  ])("%s → %s", (input, out) => {
    expect(stripNameTail(input)).toBe(out);
  });
  it("그대로 두는 이름", () => {
    for (const n of ["HanCook 한국식당", "SKY100 홍콩 전망대", "카페 Onion", "鄰聖苑", "豚キホーテ (Donki)", "아룬 사원(왓 아룬)", "忠誠號蚵仔煎충성호 굴전", "Cafe l Onion", "A l 제주도 카페 Onion"]) {
      expect(stripNameTail(n)).toBe(n);
    }
  });
  it("원문 사전 — Phố Sách Hà Nội · Pho Sach Ha Noi", () => {
    expect(knownKoreanName("Phố Sách Hà Nội")).toBe("하노이 책거리");
    expect(knownKoreanName("Pho Sach Ha Noi")).toBe("하노이 책거리");
  });
});

describe("지명 2개 붙은 지점 어절 (지시서 2026-12-27)", () => {
  it("뗀다", () => {
    expect(stripDomesticTail("느린마을양조장 부산광안리점")).toBe("느린마을양조장");
    expect(stripDomesticTail("더애월 제주애월점")).toBe("더애월");
  });
  it("지명만 / 점 없는 지명은 그대로", () => {
    expect(stripDomesticTail("카페 해운대")).toBe("카페 해운대");
    expect(stripDomesticTail("카페 광안리")).toBe("카페 광안리");
    expect(stripDomesticTail("맛집 부산광안리")).toBe("맛집 부산광안리");
  });
});
