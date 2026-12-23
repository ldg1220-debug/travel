import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { trackFeatureEvent } from "./trackFeatureEvent";

const HUMAN_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";

function setup(userAgent: string, webdriver: boolean | undefined) {
  const fetchMock = vi.fn(() => Promise.resolve(new Response(null)));
  vi.stubGlobal("window", { localStorage: { getItem: () => null, setItem: () => {} } });
  vi.stubGlobal("navigator", { userAgent, webdriver });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

describe("trackFeatureEvent 로봇 판정", () => {
  beforeEach(() => vi.unstubAllGlobals());
  afterEach(() => vi.unstubAllGlobals());

  it("navigator.webdriver 가 true 면 보내지 않는다", () => {
    const f = setup(HUMAN_UA, true);
    trackFeatureEvent("lodging_click");
    expect(f).not.toHaveBeenCalled();
  });

  it("webdriver 가 false 이고 사람 UA 면 보낸다", () => {
    const f = setup(HUMAN_UA, false);
    trackFeatureEvent("lodging_click");
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("webdriver 가 undefined 이고 사람 UA 면 보낸다", () => {
    const f = setup(HUMAN_UA, undefined);
    trackFeatureEvent("lodging_click");
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("로봇 UA 면 보내지 않는다", () => {
    const f = setup("Googlebot/2.1 (+http://www.google.com/bot.html)", false);
    trackFeatureEvent("lodging_click");
    expect(f).not.toHaveBeenCalled();
  });
});
