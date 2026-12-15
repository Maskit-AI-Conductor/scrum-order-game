import { describe, expect, it } from "vitest";
import { hudRows, polarityBadge, raceProgress } from "../src/client/shell/hud";

const racers = [
  { name: "가", emoji: "🦁", color: "#CE2C4F" },
  { name: "나", emoji: "🤖", color: "#F5B83D" },
  { name: "다", emoji: "🌏", color: "#4C7DF0" },
];

describe("live HUD", () => {
  it("ranks everyone in standing order with their emoji, colour and progress", () => {
    const rows = hudRows(
      [{ name: "나", progress: 1, slot: 1 }, { name: "다", progress: 0.624, slot: null }, { name: "가", progress: 0.2, slot: null }],
      racers,
    );
    expect(rows).toEqual([
      { rank: 1, name: "나", emoji: "🤖", color: "#F5B83D", percent: 100, placed: true },
      { rank: 2, name: "다", emoji: "🌏", color: "#4C7DF0", percent: 62, placed: false },
      { rank: 3, name: "가", emoji: "🦁", color: "#CE2C4F", percent: 20, placed: false },
    ]);
  });

  it("measures the Scrum Race by how far its people have got on average", () => {
    expect(raceProgress([{ name: "가", progress: 1, slot: 1 }, { name: "나", progress: 0.5, slot: null }])).toBe(0.75);
    expect(raceProgress([])).toBe(0);
  });
});

describe("Rule Polarity badge", () => {
  it("says in Korean who speaks first, and flags first-out as the unusual rule", () => {
    expect(polarityBadge("first-in")).toEqual({ text: "🏁 먼저 골인 = 먼저 발언", unusual: false });
    expect(polarityBadge("first-out")).toEqual({ text: "⚠️ 먼저 탈락 = 먼저 발언", unusual: true });
  });
});
