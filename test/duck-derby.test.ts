/** 🦆 duck-derby's own invariants: a current that carries, vortices that let go, logs nobody bounces off. */
import { describe, expect, it } from "vitest";
import { createDuckDerby } from "../src/client/modes/duck-derby/engine";
import { people } from "./support/simulate";

const RUNS = [
  { count: 2, seed: 101 },
  { count: 7, seed: 202 },
  { count: 11, seed: 303 },
  { count: 11, seed: 404 },
];

/** Distance from a point to the spine of a log or rock. */
function distanceToSpine(x: number, y: number, a: { x: number; y: number }, b: { x: number; y: number }): number {
  const lengthSquared = (b.x - a.x) ** 2 + (b.y - a.y) ** 2;
  const along = lengthSquared === 0 ? 0 : Math.max(0, Math.min(1, ((x - a.x) * (b.x - a.x) + (y - a.y) * (b.y - a.y)) / lengthSquared));
  return Math.hypot(x - (a.x + (b.x - a.x) * along), y - (a.y + (b.y - a.y) * along));
}

const mean = (values: number[]) => values.reduce((sum, v) => sum + v, 0) / values.length;

describe("duck-derby river", () => {
  it("flows downstream everywhere, fastest along the jet stream", () => {
    const { river } = createDuckDerby(people(3), 1).inspect();
    for (let y = river.startY + 100; y < river.finishY - 400; y += 173) {
      const jet = river.jetAt(y);
      const { left, right } = river.banksAt(y);
      // The bank farther from the jet: slack water.
      const slack = jet - left > right - jet ? left + 30 : right - 30;
      expect(river.flowAt(slack, y).y, `slack water at ${y}`).toBeGreaterThan(0);
      expect(river.speedAt(jet, y), `jet at ${y}`).toBeGreaterThan(river.speedAt(slack, y) * 1.4);
    }
  });

  it("has logs and rocks to steer around, and vortices beside the jet stream", () => {
    const { river } = createDuckDerby(people(3), 1).inspect();
    expect(river.obstacles.filter((o) => o.kind === "log").length).toBeGreaterThanOrEqual(3);
    expect(river.obstacles.filter((o) => o.kind === "rock").length).toBeGreaterThanOrEqual(2);
    expect(river.vortices.length).toBeGreaterThanOrEqual(3);
    for (const obstacle of river.obstacles) {
      for (const end of [obstacle.a, obstacle.b]) {
        const { left, right } = river.banksAt(end.y);
        expect(end.x - obstacle.radius).toBeGreaterThan(left);
        expect(end.x + obstacle.radius).toBeLessThan(right);
      }
    }
  });
});

describe("duck-derby ducks", () => {
  it("lets a duck in the jet stream outpace one outside it", () => {
    const inside: number[] = [];
    const outside: number[] = [];
    for (const seed of [1, 2, 3]) {
      const engine = createDuckDerby(people(7), seed);
      while (!engine.finished) {
        engine.step();
        for (const duck of engine.inspect().ducks) {
          if (duck.placed || duck.trapped) continue;
          (duck.inJet ? inside : outside).push(duck.vy);
        }
      }
    }
    expect(inside.length).toBeGreaterThan(500);
    expect(outside.length).toBeGreaterThan(500);
    expect(mean(inside)).toBeGreaterThan(mean(outside) * 1.2);
  });

  it("traps a duck in a vortex, spins it there, and always lets it go", () => {
    let spells = 0;
    for (const seed of [1, 2, 3, 4]) {
      const engine = createDuckDerby(people(7), seed);
      const { river } = engine.inspect();
      const heldFrames = new Map<string, number>();
      while (!engine.finished) {
        engine.step();
        for (const duck of engine.inspect().ducks) {
          if (duck.placed || !duck.trapped) {
            if ((heldFrames.get(duck.name) ?? 0) > 0) spells++;
            heldFrames.set(duck.name, 0);
            continue;
          }
          const held = (heldFrames.get(duck.name) ?? 0) + 1;
          heldFrames.set(duck.name, held);
          expect(held / 60, `${duck.name} held`).toBeLessThan(3);
          expect(river.vortices.some((v) => Math.hypot(duck.x - v.x, duck.y - v.y) <= v.radius), `${duck.name} spins inside a vortex`).toBe(true);
        }
      }
      expect(engine.elapsedMs).toBeLessThan(engine.info.watchdogMs);
    }
    expect(spells).toBeGreaterThan(3);
  });

  for (const { count, seed } of RUNS) {
    it(`keeps ${count} ducks (seed ${seed}) on the river, out of every log and rock, and never bounced back upstream`, () => {
      const engine = createDuckDerby(people(count), seed);
      const { river } = engine.inspect();
      const slowFrames = new Map<string, number>();
      while (!engine.finished) {
        engine.step();
        for (const duck of engine.inspect().ducks) {
          if (duck.placed) continue;
          const { left, right } = river.banksAt(duck.y);
          expect(duck.x - river.duckRadius, `${duck.name} left bank`).toBeGreaterThanOrEqual(left - 0.01);
          expect(duck.x + river.duckRadius, `${duck.name} right bank`).toBeLessThanOrEqual(right + 0.01);
          for (const obstacle of river.obstacles) {
            const gap = distanceToSpine(duck.x, duck.y, obstacle.a, obstacle.b) - obstacle.radius - river.duckRadius;
            expect(gap, `${duck.name} inside a ${obstacle.kind}`).toBeGreaterThan(-0.01);
          }
          if (duck.trapped) continue;
          // Steering and sliding, never a rebound: nothing throws a free duck back upstream.
          expect(duck.vy, `${duck.name} thrown upstream`).toBeGreaterThan(-15);
          // And nobody sits against a log: a free duck keeps drifting.
          const slow = duck.vy < 12 ? (slowFrames.get(duck.name) ?? 0) + 1 : 0;
          slowFrames.set(duck.name, slow);
          expect(slow / 60, `${duck.name} stalled at ${Math.round(duck.x)},${Math.round(duck.y)}`).toBeLessThan(3);
        }
      }
      expect(engine.elapsedMs).toBeLessThan(engine.info.watchdogMs);
    });
  }

  it("changes a duck's velocity gradually near logs: no rigid bounce", () => {
    const engine = createDuckDerby(people(11), 303);
    const previous = new Map<string, { vx: number; vy: number; trapped: boolean }>();
    while (!engine.finished) {
      engine.step();
      for (const duck of engine.inspect().ducks) {
        const before = previous.get(duck.name);
        previous.set(duck.name, { vx: duck.vx, vy: duck.vy, trapped: duck.trapped });
        if (duck.placed || duck.trapped || !before || before.trapped) continue;
        // A superball reverses its velocity in one frame. A duck only ever sheds what a log blocks.
        expect(Math.hypot(duck.vx - before.vx, duck.vy - before.vy), `${duck.name} jolted`).toBeLessThan(120);
        expect(duck.vx * before.vx + duck.vy * before.vy, `${duck.name} reversed`).toBeGreaterThan(-400);
      }
    }
  });

  it("trails wake ripples behind every drifting duck", () => {
    const engine = createDuckDerby(people(5), 7);
    for (let frame = 0; frame < 180; frame++) engine.step();
    for (const duck of engine.inspect().ducks) {
      expect(duck.wake.length, duck.name).toBeGreaterThanOrEqual(3);
      // Ripples are left behind: upstream of where the duck is now.
      for (const ripple of duck.wake) expect(ripple.y).toBeLessThanOrEqual(duck.y + 0.01);
    }
  });
});

describe("duck-derby finish", () => {
  it("places each duck as it goes over the waterfall, with a splash", () => {
    const engine = createDuckDerby(people(7), 5);
    const { river } = engine.inspect();
    let splashes = 0;
    while (!engine.finished) {
      const events = engine.step();
      splashes += events.filter((e) => e.type === "sound" && e.cue === "splash").length;
      const snapshot = engine.inspect();
      for (const event of events) {
        if (event.type !== "placement") continue;
        const duck = snapshot.ducks.find((d) => d.name === event.name)!;
        expect(duck.y).toBeGreaterThanOrEqual(river.finishY);
      }
    }
    expect(splashes).toBe(7);
  });

  it("calls out a duck caught in a vortex, in Korean", () => {
    const lines: string[] = [];
    for (const seed of [1, 2, 3]) {
      const engine = createDuckDerby(people(7), seed);
      while (!engine.finished) {
        for (const event of engine.step()) if (event.type === "commentary" && event.cue === "moment") lines.push(event.template ?? "");
      }
    }
    expect(lines.some((line) => line.includes("소용돌이"))).toBe(true);
    expect(lines.some((line) => line.includes("폭포"))).toBe(true);
  });
});

describe("duck-derby watchdog", () => {
  it("ends a Scrum Race that has not finished in time, placing everyone by how far they drifted", () => {
    const engine = createDuckDerby(people(7), 9, { watchdogMs: 6000 });
    let before = engine.inspect();
    let placements = 0;
    while (!engine.finished) {
      before = engine.inspect();
      placements += engine.step().filter((e) => e.type === "placement").length;
    }
    expect(engine.elapsedMs).toBeLessThanOrEqual(6000 + 17);
    expect(placements).toBe(7);
    // One frame of drift separates the snapshot from the ruling, so compare sets of near-ties loosely.
    const byDistance = [...before.ducks].sort((a, b) => b.y - a.y);
    const order = engine.speakingOrder()!;
    order.forEach((name, i) => {
      const expected = byDistance[i]!;
      const actual = byDistance.find((d) => d.name === name)!;
      expect(Math.abs(actual.y - expected.y), `${name} at slot ${i + 1}`).toBeLessThan(8);
    });
  });
});
