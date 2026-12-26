import { describe, expect, it } from "vitest";
import { landmarkKoreanName, matchesLandmarkName } from "./requiredLandmarkNames";

describe("matchesLandmarkName", () => {
  it("전망대·view 가 붙은 본 장소 이름은 일치한다 (타이베이·도쿄 회귀)", () => {
    expect(matchesLandmarkName("타이베이101 전망대", "타이베이 101")).toBe(true);
    expect(matchesLandmarkName("도쿄 스카이트리 전망대", "도쿄 스카이트리")).toBe(true);
    expect(matchesLandmarkName("Tokyo Skytree View", "tokyo skytree")).toBe(true);
  });

  it("입구·조망 골목 같은 부분 지점 이름은 불일치한다 (방콕)", () => {
    expect(matchesLandmarkName("왓 포 동쪽 입구", "왓 포")).toBe(false);
    expect(
      matchesLandmarkName("왓아룬 조망 골목(골목뷰) Night view point watarun", "왓 아룬"),
    ).toBe(false);
  });

  it("공백 차이는 무시하고 본 사원은 일치한다", () => {
    expect(matchesLandmarkName("왓포", "왓 포")).toBe(true);
    expect(matchesLandmarkName("왓 아룬", "왓 아룬")).toBe(true);
  });

  it("하노이: 괄호 병기 표기는 일치, 호수 입구·주차 부분 지점은 불일치", () => {
    expect(matchesLandmarkName("문묘(반미에우)", "문묘")).toBe(true);
    expect(matchesLandmarkName("36거리(구시가지)", "36거리")).toBe(true);
    expect(matchesLandmarkName("탕롱황성(昇龍皇城)", "탕롱황성")).toBe(true);
    expect(matchesLandmarkName("호안끼엠 호수", "호안끼엠 호수")).toBe(true);
    expect(matchesLandmarkName("호안끼엠 호수 입구", "호안끼엠 호수")).toBe(false);
    expect(matchesLandmarkName("호안끼엠 호수 주차장", "호안끼엠 호수")).toBe(false);
  });

  it("후쿠오카: 거리 병기는 일치, 입구·주차·부분 지점은 불일치", () => {
    expect(matchesLandmarkName("나카스 포장마차 거리", "나카스 포장마차")).toBe(true);
    expect(matchesLandmarkName("캐널시티 하카타", "캐널시티 하카타")).toBe(true);
    expect(matchesLandmarkName("오호리 공원 주차장", "오호리 공원")).toBe(false);
    expect(matchesLandmarkName("구시다 신사 입구", "구시다 신사")).toBe(false);
    expect(matchesLandmarkName("후쿠오카 성 조견로", "후쿠오카 타워")).toBe(false);
    expect(matchesLandmarkName("나가하마 공원", "오호리 공원")).toBe(false);
  });

  it("홍콩: 피크 트램 정류장·입구·주차장·매표소는 불일치, 본 장소는 일치", () => {
    expect(matchesLandmarkName("빅토리아 피크", "빅토리아 피크")).toBe(true);
    expect(matchesLandmarkName("스타페리", "스타페리")).toBe(true);
    expect(matchesLandmarkName("피크 트램 정류장", "빅토리아 피크")).toBe(false);
    expect(matchesLandmarkName("빅토리아 피크 입구", "빅토리아 피크")).toBe(false);
    expect(matchesLandmarkName("빅토리아 피크 주차장", "빅토리아 피크")).toBe(false);
    expect(matchesLandmarkName("만모 사원 매표소", "만모 사원")).toBe(false);
    expect(matchesLandmarkName("SKY100 홍콩 전망대", "빅토리아 피크")).toBe(false);
  });

  it("오사카: 쓰텐카쿠 전망대는 일치, 역·입구·주차장·매표소·정류장은 불일치", () => {
    expect(matchesLandmarkName("쓰텐카쿠 전망대", "쓰텐카쿠")).toBe(true);
    expect(matchesLandmarkName("오사카 성", "오사카 성")).toBe(true);
    expect(matchesLandmarkName("우메다 스카이 빌딩", "우메다 스카이 빌딩")).toBe(true);
    expect(matchesLandmarkName("구로몬 시장", "구로몬 시장")).toBe(true);
    expect(matchesLandmarkName("오사카 성 입구", "오사카 성")).toBe(false);
    expect(matchesLandmarkName("오사카 성 주차장", "오사카 성")).toBe(false);
    expect(matchesLandmarkName("오사카 성 매표소", "오사카 성")).toBe(false);
    expect(matchesLandmarkName("오사카 성 정류장", "오사카 성")).toBe(false);
    expect(matchesLandmarkName("신사이바시 역", "신사이바시")).toBe(false);
    expect(matchesLandmarkName("도톤보리 입구", "도톤보리")).toBe(false);
  });
});

describe("landmarkKoreanName", () => {
  it("영문 이름 장소가 사전 명소(별칭)에 맞으면 사전 한글 이름을 돌려준다", () => {
    expect(landmarkKoreanName("홍콩", "Man Mo Temple")).toBe("만모 사원");
    expect(landmarkKoreanName("홍콩", "Victoria Peak")).toBeNull();
  });
  it("한글이 있는 이름·사전 없는 지역은 null", () => {
    expect(landmarkKoreanName("홍콩", "만모 사원 (Man Mo Temple)")).toBeNull();
    expect(landmarkKoreanName("파리", "Man Mo Temple")).toBeNull();
    expect(landmarkKoreanName(undefined, "Man Mo Temple")).toBeNull();
  });
});

describe("오사카 대표 명소 별칭(2026-12-09)", () => {
  it("츠텐카쿠·통천각·신사이바시스지 표기도 사전 명소로 본다", async () => {
    const { matchesLandmarkName } = await import("./requiredLandmarkNames");
    expect(matchesLandmarkName("츠텐카쿠", "쓰텐카쿠")).toBe(true);
    expect(matchesLandmarkName("통천각", "쓰텐카쿠")).toBe(true);
    expect(matchesLandmarkName("신사이바시스지 상점가", "신사이바시")).toBe(true);
    expect(matchesLandmarkName("도톤보리", "쓰텐카쿠")).toBe(false);
  });
});

describe("다낭·방콕·하노이 대표 명소 별칭(2026-12-20)", () => {
  const cases: [string, string][] = [
    ["My Khe Beach", "미케 해변"],
    ["미케비치", "미케 해변"],
    ["핑크성당", "다낭 대성당"],
    ["Da Nang Cathedral", "다낭 대성당"],
    ["Dragon Bridge", "드래곤 브리지"],
    ["용다리", "드래곤 브리지"],
    ["Khaosan Road", "카오산로드"],
    ["Khao San Road", "카오산로드"],
    ["카오산 로드", "카오산로드"],
    ["호안끼엠 호", "호안끼엠 호수"],
    ["Hoan Kiem Lake", "호안끼엠 호수"],
  ];
  it.each(cases)("%s ↔ %s", (name, dict) => {
    expect(matchesLandmarkName(name, dict)).toBe(true);
  });
  it("다른 장소·부분 지점은 잡히지 않는다", () => {
    expect(matchesLandmarkName("시부야 스크램블 스퀘어", "시부야 스크램블 교차로")).toBe(false);
    expect(matchesLandmarkName("호안끼엠 호수 입구", "호안끼엠 호수")).toBe(false);
    expect(matchesLandmarkName("호안끼엠 호수 주차장", "호안끼엠 호수")).toBe(false);
    expect(matchesLandmarkName("호안끼엠 호 입구", "호안끼엠 호수")).toBe(false);
  });
  it("영문 별칭 매칭 명소는 한글 사전 이름으로 표시된다", () => {
    expect(landmarkKoreanName("다낭", "My Khe Beach")).toBe("미케 해변");
    expect(landmarkKoreanName("다낭", "Dragon Bridge")).toBe("드래곤 브리지");
    expect(landmarkKoreanName("다낭", "Da Nang Cathedral")).toBe("다낭 대성당");
    expect(landmarkKoreanName("방콕", "Khaosan Road")).toBe("카오산로드");
    expect(landmarkKoreanName("하노이", "Hoan Kiem Lake")).toBe("호안끼엠 호수");
    expect(landmarkKoreanName("도쿄", "시부야 스크램블 스퀘어")).toBeNull();
  });
  it("도쿄 시부야 스크램블 교차로 별칭(2026-12-26)", () => {
    for (const n of ["Shibuya Scramble Crossing", "시부야 교차로", "渋谷スクランブル交差点"]) {
      expect(matchesLandmarkName(n, "시부야 스크램블 교차로")).toBe(true);
    }
    expect(matchesLandmarkName("스타벅스 시부야 츠타야점", "시부야 스크램블 교차로")).toBe(false);
    expect(matchesLandmarkName("시부야 스크램블 스퀘어", "시부야 스크램블 교차로")).toBe(false);
    expect(landmarkKoreanName("도쿄", "Shibuya Scramble Crossing")).toBe("시부야 스크램블 교차로");
    expect(landmarkKoreanName("오사카", "Shibuya Scramble Crossing")).toBeNull();
  });
  it("다른 지역에서는 별칭이 번지지 않고, 이미 한글인 이름은 그대로다", () => {
    expect(landmarkKoreanName("도쿄", "Dragon Bridge")).toBeNull();
    expect(landmarkKoreanName("방콕", "Dragon Bridge")).toBeNull();
    expect(landmarkKoreanName("다낭", "Khaosan Road")).toBeNull();
    expect(landmarkKoreanName("다낭", "드래곤 브리지")).toBeNull();
    expect(landmarkKoreanName("다낭", "용다리")).toBeNull();
  });
});
