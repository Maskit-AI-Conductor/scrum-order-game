/**
 * Seam 3: the GameEngine contract, headless. One invariant suite run against every registered
 * Game Mode, so a new Game Mode is covered the moment it registers.
 */
import { describe, expect, it } from "vitest";
import { arcade } from "../src/client/modes";
import { GAME_MODE_IDS } from "../src/shared/game-modes";
import { people, recordingCanvas, simulate } from "./support/simulate";

const HEAD_COUNTS = [2, 3, 7, 11];
const SEEDS = [11, 22, 33, 44, 55];

for (const id of arcade.available()) {
  const mode = arcade.get(id)!;

  describe(`GameEngine contract: ${id}`, () => {
    it("is registered under the id it declares, with a description for the lobby", () => {
      expect(mode.info.id).toBe(id);
      expect(mode.info.name.length).toBeGreaterThan(0);
      expect(mode.info.description.length).toBeGreaterThan(0);
    });

    for (const count of HEAD_COUNTS) {
      it(`gives ${count} people a complete Speaking Order before the watchdog`, () => {
        for (const seed of SEEDS) {
          const race = simulate(mode, people(count), seed);
          expect(race.speakingOrder, `seed ${seed}`).not.toBeNull();
          expect([...race.speakingOrder!].sort()).toEqual(people(count).map((p) => p.name).sort());
          expect(race.seconds, `seed ${seed}`).toBeLessThan(mode.info.watchdogMs / 1000);
        }
      });
    }

    it("typically ends inside its pacing window, whatever the head count", () => {
      const { min, max } = mode.info.targetSeconds;
      const durations = HEAD_COUNTS.flatMap((count) => SEEDS.map((seed) => simulate(mode, people(count), seed).seconds));
      const inside = durations.filter((seconds) => seconds >= min && seconds <= max);
      const median = [...durations].sort((a, b) => a - b)[Math.floor(durations.length / 2)]!;
      expect(median).toBeGreaterThanOrEqual(min);
      expect(median).toBeLessThanOrEqual(max);
      expect(inside.length / durations.length, `durations: ${durations.map((d) => d.toFixed(1)).join(", ")}`).toBeGreaterThanOrEqual(0.9);
    });

    it("reports each placement once, in speaking sequence, matching the Speaking Order", () => {
      const race = simulate(mode, people(7), 5);
      const placements = race.events.filter((e) => e.type === "placement");
      expect(placements.map((p) => p.slot)).toEqual([1, 2, 3, 4, 5, 6, 7]);
      expect(placements.map((p) => p.name)).toEqual(race.speakingOrder);
    });

    it("shows standings for everyone throughout, placed people first in their slots", () => {
      const everyone = people(5).map((p) => p.name).sort();
      simulate(mode, people(5), 9, (engine) => {
        const standings = engine.standings();
        expect(standings.map((s) => s.name).sort()).toEqual(everyone);
        const placed = standings.filter((s) => s.slot !== null);
        expect(standings.slice(0, placed.length)).toEqual(placed);
        expect(placed.map((s) => s.slot)).toEqual(placed.map((_, i) => i + 1));
        for (const s of standings) expect(s.progress >= 0 && s.progress <= 1).toBe(true);
      });
    });

    it("replays the same Scrum Race from the same people and seed", () => {
      const first = simulate(mode, people(7), 2026);
      const again = simulate(mode, people(7), 2026);
      expect(again.speakingOrder).toEqual(first.speakingOrder);
      expect(again.seconds).toBe(first.seconds);
    });

    it("produces different Speaking Orders from different seeds", () => {
      const orders = new Set([1, 2, 3, 4, 5, 6].map((seed) => simulate(mode, people(7), seed).speakingOrder!.join()));
      expect(orders.size).toBeGreaterThan(1);
    });

    it("gives nobody a systematic advantage: over many seeds everyone speaks first and last at a plausible rate", () => {
      const four = people(4);
      const first = new Map<string, number>();
      const last = new Map<string, number>();
      const seeds = 40;
      for (let seed = 1; seed <= seeds; seed++) {
        const order = simulate(mode, four, seed * 7919).speakingOrder!;
        first.set(order[0]!, (first.get(order[0]!) ?? 0) + 1);
        last.set(order.at(-1)!, (last.get(order.at(-1)!) ?? 0) + 1);
      }
      // A fair draw gives each of four people 10 of 40. Outside 2..22 is beyond chance (p < 0.001 a side).
      for (const person of four) {
        for (const tally of [first, last]) {
          expect(tally.get(person.name) ?? 0, person.name).toBeGreaterThanOrEqual(2);
          expect(tally.get(person.name) ?? 0, person.name).toBeLessThanOrEqual(22);
        }
      }
    }, 120_000);

    it("draws every person with their emoji and name, without drawing changing the Scrum Race", () => {
      const racers = people(7);
      const { context, texts } = recordingCanvas();
      const viewport = { width: 520, height: 700 };
      const undrawn = simulate(mode, racers, 77);
      const drawn = simulate(mode, racers, 77, (engine) => engine.render(context, viewport));
      expect(drawn.speakingOrder).toEqual(undrawn.speakingOrder);
      expect(drawn.seconds).toBe(undrawn.seconds);
      for (const racer of racers) {
        expect(texts.has(racer.emoji), `${racer.name}'s emoji`).toBe(true);
        expect(texts.has(racer.name), racer.name).toBe(true);
      }
    });

    it("calls lead changes and close finishes over a handful of Scrum Races", () => {
      const cues = new Set<string>();
      for (const seed of [1, 2, 3, 4, 5, 6]) {
        for (const event of simulate(mode, people(11), seed).events) if (event.type === "commentary") cues.add(event.cue);
      }
      expect(cues.has("lead-change")).toBe(true);
      expect(cues.has("close-finish")).toBe(true);
    });

    it("draws commentary and sound cues the shell can play", () => {
      const race = simulate(mode, people(7), 3);
      expect(race.events.some((e) => e.type === "commentary")).toBe(true);
      expect(race.events.some((e) => e.type === "sound")).toBe(true);
      for (const e of race.events) {
        if (e.type === "sound") expect(e.intensity >= 0 && e.intensity <= 1).toBe(true);
        if (e.type === "commentary" && e.cue === "moment") expect(e.template).toBeTruthy();
      }
    });
  });
}

describe("the arcade", () => {
  it("has all seven Game Modes registered", () => {
    expect(arcade.available()).toEqual([...GAME_MODE_IDS]);
  });

  it("declares first-out Rule Polarity for ice-bumper only", () => {
    expect(arcade.available().filter((id) => arcade.get(id)!.info.rulePolarity === "first-out")).toEqual(["ice-bumper"]);
  });
});
