import { describe, expect, it } from "vitest";
import { GAME_MODE_IDS } from "../src/shared/game-modes";
import { GAME_MODE_CATALOG, createRegistry } from "../src/client/engine/registry";
import { pickGameMode } from "../src/client/shell/mode-picker";
import type { GameMode } from "../src/client/engine/contract";

function stubMode(id: (typeof GAME_MODE_IDS)[number]): GameMode {
  return { info: GAME_MODE_CATALOG[id], create: () => { throw new Error("not under test"); } };
}

describe("Game Mode catalogue", () => {
  it("describes all seven Game Modes with an emoji, Korean name and one-line description", () => {
    expect(Object.keys(GAME_MODE_CATALOG)).toEqual([...GAME_MODE_IDS]);
    expect(GAME_MODE_CATALOG["marble-pinball"]).toMatchObject({ emoji: "🔮", name: "리얼 마블 핀볼", rulePolarity: "first-in" });
    for (const id of GAME_MODE_IDS) expect(GAME_MODE_CATALOG[id].description.length).toBeGreaterThan(5);
  });

  it("gives only ice-bumper first-out Rule Polarity", () => {
    const firstOut = GAME_MODE_IDS.filter((id) => GAME_MODE_CATALOG[id].rulePolarity === "first-out");
    expect(firstOut).toEqual(["ice-bumper"]);
  });
});

describe("Game Mode registry", () => {
  it("lists a Game Mode as available once it registers, in catalogue order", () => {
    const registry = createRegistry();
    expect(registry.available()).toEqual([]);
    registry.register(stubMode("duck-derby"));
    registry.register(stubMode("marble-pinball"));
    expect(registry.available()).toEqual(["marble-pinball", "duck-derby"]);
    expect(registry.get("duck-derby")?.info.name).toBe("급류 덕 더비");
    expect(registry.get("ice-bumper")).toBeUndefined();
  });

  it("refuses to register the same Game Mode twice", () => {
    const registry = createRegistry();
    registry.register(stubMode("duck-derby"));
    expect(() => registry.register(stubMode("duck-derby"))).toThrow(/duck-derby/);
  });
});

describe("picking a Game Mode", () => {
  const all = [...GAME_MODE_IDS];

  it("never picks the Game Mode shown last, whatever the dice say", () => {
    for (let i = 0; i < 200; i++) {
      expect(pickGameMode(all, "ghost-ladder", () => i / 200)).not.toBe("ghost-ladder");
    }
  });

  it("can reach every other Game Mode", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 600; i++) seen.add(pickGameMode(all, "ghost-ladder", () => i / 600)!);
    expect(seen.size).toBe(6);
  });

  it("draws only from available Game Modes", () => {
    expect(pickGameMode(["marble-pinball", "duck-derby"], "marble-pinball", () => 0.99)).toBe("duck-derby");
  });

  it("keeps the only available Game Mode even if it was shown last", () => {
    expect(pickGameMode(["marble-pinball"], "marble-pinball", () => 0.5)).toBe("marble-pinball");
  });

  it("picks nothing when no Game Mode is available", () => {
    expect(pickGameMode([], null, () => 0.5)).toBeNull();
  });
});
