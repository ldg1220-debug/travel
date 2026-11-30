import { describe, expect, it } from "vitest";
import { detailPlaceForItem } from "./catalogPlace";
import { plannerTicketLinkUrl } from "./ticketAffiliate";
import { resolveLodgingCity } from "./lodgingAffiliate";
import type { ItineraryItem, Place } from "./types";

const fallback = (name: string): Place => ({ id: "", placeId: "", name, category: "", color: "", lat: 0, lng: 0, icon: "" }) as unknown as Place;
const env = { marker: "m", trs: "t", campaign: { klook: "137" }, program: { klook: "4110" } } as never;

// 공유 응답(/api/itineraries/shared)과 같은 모양 — 스토어는 placesFromItems 로 category "Place" 를 합성한다.
function sheetUrl(name: string, category: string) {
  const item = { id: "1", placeId: "ChIJx", name, category, date: "2026-11-30", time: "10:00", coordinates: { lat: 35.71, lng: 139.81 } } as ItineraryItem;
  const synthesized = { id: "ChIJx", placeId: "ChIJx", name, category: "Place", color: "", lat: 35.71, lng: 139.81, icon: "" } as unknown as Place;
  const place = detailPlaceForItem(item, [synthesized], fallback);
  const region = resolveLodgingCity({ viewerMode: true, viewerTitle: "도쿄 여행 코스", currentCity: "새 여행" });
  return plannerTicketLinkUrl({ category: place.category, name: place.name }, region, env);
}

describe("계획 화면 시트 입장권 링크", () => {
  it("스카이트리는 표시, sub_id 에 _planner", () => {
    expect(sheetUrl("도쿄 스카이트리", "전망대")).toContain("sub_id=");
    expect(decodeURIComponent(sheetUrl("도쿄 스카이트리", "전망대") ?? "")).toContain("tradule_도쿄_ticket_planner");
  });
  it("도쿄도청 북쪽 전망대·음식점은 미표시", () => {
    expect(sheetUrl("도쿄도청 북쪽 전망대", "전망대")).toBeNull();
    expect(sheetUrl("이치란 라멘", "음식점")).toBeNull();
  });
  it("카탈로그에 없으면 fallback 도 item.category 사용", () => {
    const item = { id: "1", placeId: "z", name: "도쿄 스카이트리", category: "전망대", coordinates: { lat: 1, lng: 1 } } as ItineraryItem;
    expect(detailPlaceForItem(item, [], fallback).category).toBe("전망대");
  });
});
