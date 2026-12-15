/** 🪜 ghost-ladder's own invariants: a one-to-one ladder, fog that lifts as runners arrive, boosts that only change pace. */
import { describe, expect, it } from "vitest";
import { createGhostLadder, type LadderSnapshot } from "../src/client/modes/ghost-ladder/engine";
import type { Racer } from "../src/client/engine/contract";
import { people, recordingCanvas } from "./support/simulate";

const HEAD_COUNTS = [2, 3, 4, 5, 7, 9, 11, 13];
const SEEDS = Array.from({ length: 40 }, (_, i) => 17 + i * 7919);

const mean = (values: number[]) => values.reduce((sum, v) => sum + v, 0) / values.length;

/** `count` people, going past a full lobby: the team may grow. */
function crowd(count: number): Racer[] {
  const extras = Array.from({ length: Math.max(0, count - 11) }, (_, i) => ({ name: `신입${i + 1}`, emoji: "🙂", color: "#888888" }));
  return [...people(Math.min(count, 11)), ...extras];
}

function finish(engine: ReturnType<typeof createGhostLadder>): string[] {
  while (!engine.finished) engine.step();
  return engine.speakingOrder()!;
}

/**
 * The slot each start column leads to, worked out the classic way: take the bridges top to
 * bottom and swap whoever stands on their two columns. Escalators play no part.
 */
function slotsByStartColumn({ ladder }: LadderSnapshot): number[] {
  const standingOn = ladder.columns.map((_, column) => column);
  for (const rung of [...ladder.rungs].filter((r) => r.bridge).sort((a, b) => a.y - b.y)) {
    [standingOn[rung.left], standingOn[rung.left + 1]] = [standingOn[rung.left + 1]!, standingOn[rung.left]!];
  }
  const slots: number[] = [];
  standingOn.forEach((startColumn, bottomColumn) => (slots[startColumn] = ladder.slots[bottomColumn]!));
  return slots;
}

describe("ghost-ladder ladder", () => {
  it("gives every person their own start column and sends them all down at once", () => {
    const engine = createGhostLadder(people(7), 3);
    const start = engine.inspect();
    expect(start.runners.map((r) => r.startColumn).sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    for (const runner of start.runners) {
      expect(runner.y).toBe(0);
      expect(runner.x).toBe(start.ladder.columns[runner.startColumn]);
    }
    for (let frame = 0; frame < 60; frame++) engine.step();
    for (const runner of engine.inspect().runners) expect(runner.y, runner.name).toBeGreaterThan(20);
  });

  it("maps start columns one-to-one onto the slots 1st..Nth, for every seed and bridge layout", () => {
    for (const count of HEAD_COUNTS) {
      for (const seed of SEEDS) {
        const engine = createGhostLadder(crowd(count), seed);
        const start = engine.inspect();
        const expected = slotsByStartColumn(start);
        expect([...start.ladder.slots].sort((a, b) => a - b), `labels, ${count} people, seed ${seed}`).toEqual(
          Array.from({ length: count }, (_, i) => i + 1),
        );
        expect([...expected].sort((a, b) => a - b), `${count} people, seed ${seed}`).toEqual(Array.from({ length: count }, (_, i) => i + 1));

        const order = finish(engine);
        const end = engine.inspect();
        for (const runner of end.runners) {
          const slot = order.indexOf(runner.name) + 1;
          expect(slot, `${runner.name}, ${count} people, seed ${seed}`).toBe(expected[runner.startColumn]);
          // Standing in the slot it was led to, at the foot of the ladder.
          expect(end.ladder.slots[end.ladder.columns.indexOf(runner.x)]).toBe(slot);
          expect(runner.y).toBe(end.ladder.depth);
        }
      }
    }
  });

  it("lays a different ladder for a different seed", () => {
    const layouts = new Set([1, 2, 3, 4, 5].map((seed) => JSON.stringify(createGhostLadder(people(5), seed).inspect().ladder.rungs.map((r) => [r.left, r.bridge]))));
    expect(layouts.size).toBeGreaterThan(1);
  });

  it("labels the bottom slots 1번..N번", () => {
    const { context, texts } = recordingCanvas();
    createGhostLadder(people(7), 3).render(context, { width: 520, height: 700 });
    for (let slot = 1; slot <= 7; slot++) expect(texts.has(`${slot}번`), `${slot}번`).toBe(true);
  });
});

describe("ghost-ladder fog", () => {
  it("hides every rung as ? fog at the start", () => {
    const engine = createGhostLadder(people(7), 3);
    expect(engine.inspect().ladder.rungs.length).toBeGreaterThan(10);
    for (const rung of engine.inspect().ladder.rungs) {
      expect(rung.revealed).toBe(false);
      expect(rung.crossed).toBe(false);
    }
    const { context, texts } = recordingCanvas();
    engine.render(context, { width: 520, height: 700 });
    expect(texts.has("?")).toBe(true);
  });

  it("lifts the fog off a rung only once a runner has reached it", () => {
    for (const seed of [1, 2, 3]) {
      const engine = createGhostLadder(people(7), seed);
      let seen = new Set<number>();
      while (!engine.finished) {
        engine.step();
        const { ladder, runners } = engine.inspect();
        ladder.rungs.forEach((rung, i) => {
          if (!rung.revealed || seen.has(i)) return;
          seen.add(i);
          const ends = [ladder.columns[rung.left]!, ladder.columns[rung.left + 1]!];
          const near = runners.some((r) => r.x >= ends[0]! - 1 && r.x <= ends[1]! + 1 && Math.abs(r.y - rung.y) < 90);
          expect(near, `rung at ${rung.y.toFixed(0)}, seed ${seed}`).toBe(true);
        });
      }
    }
  });

  it("lights up every bridge as it is crossed, leaving no fog by the finish", () => {
    const engine = createGhostLadder(people(7), 5);
    const crossedBeforeRevealed: number[] = [];
    while (!engine.finished) {
      engine.step();
      engine.inspect().ladder.rungs.forEach((rung, i) => {
        if (rung.crossed && !rung.revealed) crossedBeforeRevealed.push(i);
      });
    }
    expect(crossedBeforeRevealed).toEqual([]);
    for (const rung of engine.inspect().ladder.rungs) {
      expect(rung.revealed).toBe(true);
      // Decoys turn out to be nothing; every real bridge was crossed.
      expect(rung.crossed).toBe(rung.bridge);
    }
  });
});

describe("ghost-ladder escalators", () => {
  it("carries a runner down faster than the open ladder", () => {
    const riding: number[] = [];
    const walking: number[] = [];
    for (const seed of [1, 2, 3, 4]) {
      const engine = createGhostLadder(people(7), seed);
      expect(engine.inspect().ladder.escalators.length).toBeGreaterThanOrEqual(2);
      while (!engine.finished) {
        engine.step();
        for (const runner of engine.inspect().runners) {
          if (runner.placed || runner.crossing) continue;
          (runner.onEscalator ? riding : walking).push(runner.descent);
        }
      }
    }
    expect(riding.length).toBeGreaterThan(200);
    expect(mean(riding)).toBeGreaterThan(mean(walking) * 1.5);
  });

  it("is ridden only by whoever is on its column, between its two ends", () => {
    const engine = createGhostLadder(people(11), 8);
    const { ladder } = engine.inspect();
    while (!engine.finished) {
      engine.step();
      for (const runner of engine.inspect().runners) {
        if (!runner.onEscalator) continue;
        const under = ladder.escalators.some((e) => ladder.columns[e.column] === runner.x && runner.y >= e.from - 12 && runner.y <= e.to + 12);
        expect(under, runner.name).toBe(true);
      }
    }
  });
});

describe("ghost-ladder runners", () => {
  it("never climbs back up, and lands each runner in slot order", () => {
    for (const { count, seed } of [{ count: 2, seed: 101 }, { count: 7, seed: 202 }, { count: 11, seed: 303 }]) {
      const engine = createGhostLadder(people(count), seed);
      const deepest = new Map<string, number>();
      const landed: number[] = [];
      while (!engine.finished) {
        const events = engine.step();
        const { ladder, runners } = engine.inspect();
        for (const runner of runners) {
          expect(runner.y, `${runner.name} climbed`).toBeGreaterThanOrEqual(deepest.get(runner.name) ?? 0);
          deepest.set(runner.name, runner.y);
        }
        for (const event of events) {
          if (event.type !== "placement") continue;
          const runner = runners.find((r) => r.name === event.name)!;
          expect(runner.y).toBe(ladder.depth);
          expect(ladder.slots[ladder.columns.indexOf(runner.x)]).toBe(event.slot);
          landed.push(event.slot);
        }
      }
      expect(landed).toEqual(Array.from({ length: count }, (_, i) => i + 1));
      expect(engine.elapsedMs).toBeLessThan(engine.info.watchdogMs);
    }
  });

  it("calls out the fog, the bridges and the escalators, in Korean", () => {
    const lines: string[] = [];
    for (const seed of [1, 2, 3]) {
      const engine = createGhostLadder(people(7), seed);
      while (!engine.finished) {
        for (const event of engine.step()) if (event.type === "commentary" && event.cue === "moment") lines.push(event.template ?? "");
      }
    }
    for (const word of ["안개", "다리", "에스컬레이터"]) expect(lines.some((line) => line.includes(word)), word).toBe(true);
  });
});

describe("ghost-ladder watchdog", () => {
  it("ends a Scrum Race that has not finished in time, dropping everyone into the slot the ladder leads them to", () => {
    const engine = createGhostLadder(people(7), 9, { watchdogMs: 6000 });
    const expected = slotsByStartColumn(engine.inspect());
    let placements = 0;
    while (!engine.finished) placements += engine.step().filter((e) => e.type === "placement").length;
    expect(engine.elapsedMs).toBeLessThanOrEqual(6000 + 17);
    expect(placements).toBe(7);
    const order = engine.speakingOrder()!;
    for (const runner of engine.inspect().runners) expect(order.indexOf(runner.name) + 1).toBe(expected[runner.startColumn]);
  });
});
