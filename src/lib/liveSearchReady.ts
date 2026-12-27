/**
 * 탐색의 실시간 검색(`discover-live-search`)을 부를 시점 — 작업지시서 2026-12-27 §1-4.
 * 첫 `discover-search` 응답으로 종류 칩이 정해진 뒤(autoSynced), 이용자가 칩을 직접 고른 뒤,
 * 또는 첫 응답이 실패했을 때만 부른다. 그 전에 부르면 "all" 과 자동 선택된 종류로 두 번 나갈 수 있다.
 */
export function liveSearchReady(autoSynced: boolean, userPickedCategory: boolean, searchFailed: boolean): boolean {
  return autoSynced || userPickedCategory || searchFailed;
}
