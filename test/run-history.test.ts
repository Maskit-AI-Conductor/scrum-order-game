import { describe, expect, it } from "vitest";
import { copyText, speakerStreaks, streakTags, weeklyFirstCounts, type Run } from "../src/client/shell/run-history";

/** Runs newest first, as GET /api/history returns them. `at` defaults to consecutive mornings back from 15 Dec. */
function runs(...orders: (string[] | { at: string; order: string[] })[]): Run[] {
  return orders.map((entry, i) => {
    const order = Array.isArray(entry) ? entry : entry.order;
    const at = Array.isArray(entry) ? new Date(Date.UTC(2026, 11, 15 - i, 1)).toISOString() : entry.at;
    return { at, gameMode: "marble-pinball", rulePolarity: "first-in", speakingOrder: order };
  });
}

describe("speaker streaks", () => {
  it("reports who has spoken first and last in the latest consecutive Scrum Races", () => {
    const history = runs(["가", "나", "다"], ["가", "다", "나"], ["가", "나", "다"], ["나", "가", "다"]);
    expect(speakerStreaks(history)).toEqual({ first: { name: "가", count: 3 }, last: null });
  });

  it("counts a last-speaker streak", () => {
    const history = runs(["가", "나", "다"], ["나", "가", "다"], ["다", "나", "가"]);
    expect(speakerStreaks(history)).toEqual({ first: null, last: { name: "다", count: 2 } });
  });

  it("reports no streak below two, or with no history", () => {
    expect(speakerStreaks(runs(["가", "나"]))).toEqual({ first: null, last: null });
    expect(speakerStreaks([])).toEqual({ first: null, last: null });
  });
});

describe("streak tags on a result", () => {
  it("tags the first and last speaker when the new Scrum Race extends a streak", () => {
    const earlier = runs(["가", "나", "다"], ["가", "다", "나"]);
    expect(streakTags(["가", "나", "다"], earlier)).toEqual({ 가: "3연속 1번", 다: "2연속 마지막" });
  });

  it("tags nobody when nothing repeats", () => {
    expect(streakTags(["나", "가", "다"], runs(["가", "나", "라"]))).toEqual({});
  });
});

describe("this week's first-speaker counts", () => {
  // Tuesday 15 Dec 2026, 10:00 in Korea. The week began Monday 14 Dec, 00:00 Korea = 13 Dec 15:00 UTC.
  const now = new Date("2026-12-15T01:00:00.000Z");

  it("counts first speakers since Monday in Korea time, most first", () => {
    const history = runs(
      { at: "2026-12-15T00:30:00.000Z", order: ["가", "나"] },
      { at: "2026-12-14T01:00:00.000Z", order: ["나", "가"] },
      { at: "2026-12-13T15:30:00.000Z", order: ["가", "나"] }, // Monday 00:30 in Korea
      { at: "2026-12-13T14:30:00.000Z", order: ["나", "가"] }, // Sunday 23:30 in Korea: last week
    );
    expect(weeklyFirstCounts(history, now)).toEqual([{ name: "가", count: 2 }, { name: "나", count: 1 }]);
  });
});

describe("copied Speaking Order", () => {
  const info = { emoji: "🔮", name: "리얼 마블 핀볼" };
  const people = [{ name: "박지호", emoji: "🌏" }, { name: "배호연", emoji: "🦁" }];

  it("is a dated heading naming the Game Mode, then the numbered Speaking Order", () => {
    expect(copyText(people, info, new Date("2026-12-15T01:00:00.000Z"))).toBe(
      "🏁 12/15(화) 발언 순서 · 🔮 리얼 마블 핀볼\n1. 🌏 박지호\n2. 🦁 배호연",
    );
  });

  it("dates by Korea time and never mentions the morning scrum", () => {
    const text = copyText(people, info, new Date("2026-12-15T16:00:00.000Z")); // 01:00 on the 16th in Korea
    expect(text).toContain("12/16(수)");
    expect(text).not.toMatch(/아침|스크럼/);
  });
});
