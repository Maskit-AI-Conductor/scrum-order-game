/** 🧊 ice-bumper's own invariants: first-out Rule Polarity, ice that only shrinks, and a rule nobody can miss. */
import { describe, expect, it } from "vitest";
import { createIceBumper, iceBumper, type IceSnapshot } from "../src/client/modes/ice-bumper/engine";
import { people, recordingCanvas, simulate } from "./support/simulate";

const RUNS = [
  { count: 2, seed: 101 },
  { count: 3, seed: 5 },
  { count: 7, seed: 202 },
  { count: 11, seed: 303 },
  { count: 11, seed: 404 },
];

/** Runs a whole Scrum Race, handing each frame's snapshot (and the frame before's) to `watch`. */
function watchRace(count: number, seed: number, watch: (now: IceSnapshot, before: IceSnapshot) => void) {
  const engine = createIceBumper(people(count), seed);
  let before = engine.inspect();
  while (!engine.finished) {
    engine.step();
    const now = engine.inspect();
    watch(now, before);
    before = now;
  }
  return engine;
}

describe("ice-bumper Rule Polarity", () => {
  for (const { count, seed } of RUNS) {
    it(`makes the order ${count} stones leave the ice (seed ${seed}) the Speaking Order, last survivor last`, () => {
      const eliminated: string[] = [];
      const engine = watchRace(count, seed, (now) => {
        for (const stone of now.stones) if (!stone.alive && !eliminated.includes(stone.name)) eliminated.push(stone.name);
      });
      const order = engine.speakingOrder()!;
      expect(eliminated).toHaveLength(count - 1);
      expect(order.slice(0, -1)).toEqual(eliminated);
      // The last survivor never left the ice, and speaks last.
      expect(eliminated).not.toContain(order.at(-1));
    });
  }

  it("gives the first speaking slot to the first stone out, the moment it leaves the ice", () => {
    const engine = createIceBumper(people(7), 31);
    while (!engine.finished) {
      const before = engine.inspect();
      const placedBefore = engine.standings().filter((s) => s.slot !== null).length;
      const placements = engine.step().filter((e) => e.type === "placement");
      const now = engine.inspect();
      const left = now.stones.filter((s, i) => !s.alive && before.stones[i]!.alive).map((s) => s.name);
      // Slots are handed out in order from 1: the first stone out gets slot 1.
      expect(placements.map((p) => p.slot)).toEqual(placements.map((_, i) => placedBefore + i + 1));
      // Whoever left the ice this frame is placed this frame, in the next slots; the survivor follows.
      expect(placements.slice(0, left.length).map((p) => p.name).sort()).toEqual([...left].sort());
      if (placements.length > left.length) expect(now.stones.filter((s) => s.alive)).toHaveLength(1);
    }
  });
});

describe("ice-bumper rink", () => {
  it("starts everyone on a ring of ice with a hole in the middle, well clear of both edges", () => {
    const { rink, stones } = createIceBumper(people(11), 3).inspect();
    expect(rink.holeRadius).toBeGreaterThan(0);
    expect(rink.solidTiles).toBe(rink.totalTiles);
    for (const stone of stones) {
      const radius = Math.hypot(stone.x, stone.y);
      expect(stone.alive).toBe(true);
      expect(radius).toBeGreaterThan(rink.holeRadius + 30);
      expect(radius).toBeLessThan(rink.outerRadius - 30);
    }
  });

  it("only ever loses ice, its edge moving inward, and is due to have none left before the watchdog", () => {
    const start = createIceBumper(people(7), 8).inspect().rink;
    expect(start.lastTileFallsAtMs).toBeLessThan(iceBumper.info.watchdogMs);
    let outermostAtHalf = start.outerRadius;
    const engine = watchRace(7, 8, (now, before) => {
      expect(now.rink.solidTiles + now.rink.crackingTiles).toBeLessThanOrEqual(before.rink.solidTiles + before.rink.crackingTiles);
      if (Math.abs(now.elapsedMs - 15_000) < 10) outermostAtHalf = now.rink.iceEdgeRadius;
    });
    const end = engine.inspect().rink;
    expect(outermostAtHalf).toBeLessThan(start.outerRadius);
    expect(end.iceEdgeRadius).toBeLessThan(outermostAtHalf);
    expect(end.solidTiles).toBeLessThan(start.totalTiles / 2);
  });

  for (const { count, seed } of RUNS) {
    it(`eliminates each of ${count} stones (seed ${seed}) exactly when it is no longer over ice`, () => {
      watchRace(count, seed, (now) => {
        for (const stone of now.stones) {
          // Alive means over ice, and only that: no stone hangs over open water, none is out while on a tile.
          // (The last survivor is the one exception: the Scrum Race is over, whatever its tile does.)
          const lastOne = stone.alive && now.stones.filter((s) => s.alive).length === 1;
          if (!lastOne) expect(stone.alive, stone.name).toBe(stone.overIce);
          const radius = Math.hypot(stone.x, stone.y);
          if (stone.alive) {
            expect(radius, stone.name).toBeGreaterThanOrEqual(now.rink.holeRadius);
            expect(radius, stone.name).toBeLessThanOrEqual(now.rink.outerRadius);
          }
        }
      });
    });
  }

  it("holds a two-stone duel until the pacing window, then ends it", () => {
    // With two stones there is one elimination: nobody may fall early, and the shrinking ice ends it on time.
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
      const race = simulate(iceBumper, people(2), seed);
      expect(race.seconds, `seed ${seed}`).toBeGreaterThanOrEqual(24);
      expect(race.seconds, `seed ${seed}`).toBeLessThanOrEqual(32);
    }
  });
});

describe("ice-bumper stones", () => {
  it("dash and bump each other, crack the ice, and splash once per stone that falls in", () => {
    const race = simulate(iceBumper, people(7), 14);
    const sounds = race.events.filter((e) => e.type === "sound").map((e) => e.cue);
    expect(sounds).toContain("whoosh");
    expect(sounds).toContain("impact");
    expect(sounds).toContain("crack");
    expect(sounds.filter((cue) => cue === "splash")).toHaveLength(6);
  });

  it("slide from frame to frame: no stone ever jumps", () => {
    watchRace(7, 21, (now, before) => {
      now.stones.forEach((stone, i) => {
        const was = before.stones[i]!;
        if (!stone.alive || !was.alive) return;
        expect(Math.hypot(stone.x - was.x, stone.y - was.y), stone.name).toBeLessThan(9);
      });
    });
  });

  it("call out who is closest to going in, in words that fit first-out", () => {
    const lines = new Set<string>();
    for (const seed of [1, 2, 3]) {
      for (const event of simulate(iceBumper, people(11), seed).events) {
        if (event.type === "commentary") {
          // Every line is the Game Mode's own: the shared "takes the lead" lines would mislead here.
          expect(event.template, event.cue).toBeTruthy();
          lines.add(event.template!);
        }
      }
    }
    expect([...lines].some((line) => line.includes("탈락"))).toBe(true);
    expect([...lines].every((line) => !line.includes("선두"))).toBe(true);
  });
});

describe("ice-bumper rule badge", () => {
  const RULE = "⚠️ 먼저 떨어지면 1번 발언 · 최후 생존자가 마지막 발언";

  it("is drawn on every frame of the Scrum Race, from before the start to the end", () => {
    const engine = createIceBumper(people(5), 4);
    const viewport = { width: 520, height: 700 };
    let frames = 0;
    do {
      const { context, texts } = recordingCanvas();
      engine.render(context, viewport);
      expect(texts.has(RULE), `frame ${frames}`).toBe(true);
      engine.step();
      frames++;
    } while (!engine.finished);
    const { context, texts } = recordingCanvas();
    engine.render(context, viewport);
    expect(texts.has(RULE)).toBe(true);
  });

  it("counts down how many stones are still on the ice", () => {
    const engine = createIceBumper(people(5), 4);
    const viewport = { width: 520, height: 700 };
    const start = recordingCanvas();
    engine.render(start.context, viewport);
    expect(start.texts.has("생존 5 / 5")).toBe(true);
    while (!engine.finished) engine.step();
    const end = recordingCanvas();
    engine.render(end.context, viewport);
    expect(end.texts.has("생존 1 / 5")).toBe(true);
  });
});

describe("ice-bumper watchdog", () => {
  it("ends a Scrum Race that has not finished in time: whoever is nearest the water speaks first", () => {
    const engine = createIceBumper(people(7), 9, { watchdogMs: 3000 });
    let before = engine.standings();
    let placements = 0;
    while (!engine.finished) {
      before = engine.standings();
      placements += engine.step().filter((e) => e.type === "placement").length;
    }
    expect(engine.elapsedMs).toBeLessThanOrEqual(3000 + 17);
    expect(placements).toBe(7);
    expect(engine.speakingOrder()).toEqual(before.map((s) => s.name));
  });
});
