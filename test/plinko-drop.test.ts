/** 🎯 plinko-drop's own invariants: the realistic-gravity constants (ADR-0002) and a board nothing bounces back up. */
import { describe, expect, it } from "vitest";
import { createPlinkoDrop, plinkoDrop } from "../src/client/modes/plinko-drop/engine";
import { people, recordingCanvas, simulate } from "./support/simulate";

const RUNS = [
  { count: 2, seed: 101 },
  { count: 7, seed: 202 },
  { count: 11, seed: 303 },
  { count: 11, seed: 404 },
];

describe("plinko-drop physics", () => {
  it("runs at gravity 0.95 with 2 substeps per frame", () => {
    const { physics } = createPlinkoDrop(people(3), 1).inspect();
    expect(physics.gravityY).toBe(0.95);
    expect(physics.substepsPerFrame).toBe(2);
  });

  it("gives balls and pegs restitution 0.22", () => {
    const snapshot = createPlinkoDrop(people(3), 1).inspect();
    expect(snapshot.physics).toMatchObject({ ballRestitution: 0.22, pegRestitution: 0.22 });
    expect(snapshot.balls.every((ball) => ball.restitution === 0.22)).toBe(true);
  });

  it("turns the side bells and the windmill with an angular velocity that matches their motion", () => {
    const engine = createPlinkoDrop(people(7), 7);
    while (!engine.finished) {
      engine.step();
      for (const spinner of engine.inspect().spinners) {
        // What collisions see is exactly how far the part turned: never a teleport.
        expect(spinner.angularVelocity).toBeCloseTo(spinner.turnPerSubstep, 10);
        expect(Math.abs(spinner.turnPerSubstep)).toBeGreaterThan(0);
        expect(Math.abs(spinner.turnPerSubstep)).toBeLessThan(0.05);
      }
    }
  });
});

describe("plinko-drop board", () => {
  it("is a 14-row staggered Galton pegboard", () => {
    const { board } = createPlinkoDrop(people(3), 1).inspect();
    expect(board.pegRows).toHaveLength(14);
    for (let row = 1; row < board.pegRows.length; row++) {
      const above = board.pegRows[row - 1]!;
      const here = board.pegRows[row]!;
      expect(here.y).toBeGreaterThan(above.y);
      // Staggered: no peg sits straight under a peg of the row above.
      for (const x of here.xs) expect(above.xs.some((other) => Math.abs(other - x) < 1)).toBe(false);
    }
  });

  it("has two side bells turning opposite ways, a funnel midway down the rows, and finish gates at the bottom", () => {
    const engine = createPlinkoDrop(people(3), 1);
    engine.step();
    const { board, spinners } = engine.inspect();
    const bells = spinners.filter((s) => s.kind === "bell");
    expect(bells).toHaveLength(2);
    expect(Math.sign(bells[0]!.turnPerSubstep)).toBe(-Math.sign(bells[1]!.turnPerSubstep));
    expect(board.pegRows.filter((row) => row.y < board.funnelY)).toHaveLength(7);
    expect(board.pegRows.filter((row) => row.y > board.funnelY)).toHaveLength(7);
    expect(board.gates).toBeGreaterThanOrEqual(4);
    expect(board.finishY).toBeGreaterThan(board.pegRows.at(-1)!.y);
  });

  for (const { count, seed } of RUNS) {
    it(`never lets any of ${count} balls (seed ${seed}) rebound higher than it fell, get stuck or leave the board`, () => {
      const engine = createPlinkoDrop(people(count), seed);
      const { board } = engine.inspect();
      const deepest = new Map<string, number>();
      const stillFrames = new Map<string, number>();
      while (!engine.finished) {
        engine.step();
        for (const ball of engine.inspect().balls) {
          if (ball.state !== "falling") continue;
          // Never lost outside the board.
          expect(ball.x, `${ball.name} x`).toBeGreaterThan(0);
          expect(ball.x, `${ball.name} x`).toBeLessThan(board.width);
          expect(ball.y, `${ball.name} y`).toBeGreaterThanOrEqual(board.dropY - 1);
          // No superball pop: at restitution 0.22 a ball never climbs back a peg row (38 px).
          const low = Math.max(deepest.get(ball.name) ?? ball.y, ball.y);
          deepest.set(ball.name, low);
          expect(low - ball.y, `${ball.name} bounced back up at ${Math.round(ball.x)},${Math.round(ball.y)}`).toBeLessThan(38);
          // Never motionless on the board for long.
          const still = ball.speed < 0.15 ? (stillFrames.get(ball.name) ?? 0) + 1 : 0;
          stillFrames.set(ball.name, still);
          expect(still / 60, `${ball.name} sat still at ${Math.round(ball.x)},${Math.round(ball.y)}`).toBeLessThan(4);
        }
      }
      expect(engine.elapsedMs).toBeLessThan(engine.info.watchdogMs);
    });
  }

  it("never throws a ball upward faster than a low-restitution bounce allows", () => {
    for (const { count, seed } of RUNS) {
      const engine = createPlinkoDrop(people(count), seed);
      let fastestFall = 0;
      let fastestRise = 0;
      while (!engine.finished) {
        engine.step();
        for (const ball of engine.inspect().balls) {
          if (ball.state !== "falling") continue;
          fastestFall = Math.max(fastestFall, ball.vy);
          fastestRise = Math.max(fastestRise, -ball.vy);
        }
      }
      // A superball (restitution 0.7) would come back at most of its falling speed.
      expect(fastestRise, `seed ${seed}`).toBeLessThan(fastestFall * 0.45);
    }
  });
});

describe("plinko-drop drops", () => {
  it("keeps everyone in the tray until their drop, then lets them fall from the top", () => {
    const engine = createPlinkoDrop(people(7), 12);
    const { board } = engine.inspect();
    expect(engine.inspect().balls.every((ball) => ball.state === "waiting")).toBe(true);
    const seenFalling = new Set<string>();
    while (!engine.finished) {
      engine.step();
      for (const ball of engine.inspect().balls) {
        if (ball.state !== "falling" || seenFalling.has(ball.name)) continue;
        seenFalling.add(ball.name);
        expect(ball.y).toBeLessThan(board.pegRows[0]!.y);
      }
    }
    expect(seenFalling.size).toBe(7);
  });

  it("does not show who drops next: people waiting stand in an order unrelated to the drop order", () => {
    let matches = 0;
    const seeds = [1, 2, 3, 4, 5, 6, 7, 8];
    for (const seed of seeds) {
      const engine = createPlinkoDrop(people(7), seed);
      const waitingOrder = engine.standings().map((s) => s.name);
      const dropOrder: string[] = [];
      while (!engine.finished) {
        engine.step();
        for (const ball of engine.inspect().balls) if (ball.state !== "waiting" && !dropOrder.includes(ball.name)) dropOrder.push(ball.name);
      }
      if (dropOrder.join() === waitingOrder.join()) matches++;
    }
    expect(matches).toBeLessThan(seeds.length / 2);
  });

  it("gives each of the 14 rows its own note, and rings the side bells", () => {
    const cues = new Map<string, number[]>();
    for (const seed of [1, 2, 3]) {
      for (const event of simulate(plinkoDrop, people(11), seed).events) {
        if (event.type !== "sound") continue;
        cues.set(event.cue, [...(cues.get(event.cue) ?? []), event.pitch ?? -1]);
      }
    }
    const pegPitches = new Set(cues.get("peg"));
    expect(pegPitches.size).toBe(14);
    for (const pitch of pegPitches) expect(pitch >= 0 && pitch <= 1).toBe(true);
    expect(cues.get("bell")?.length ?? 0).toBeGreaterThan(0);
  });

  it("draws the side bells and the finish", () => {
    const { context, texts } = recordingCanvas();
    simulate(plinkoDrop, people(5), 4, (engine) => engine.render(context, { width: 520, height: 700 }));
    for (const text of ["🔔", "🏁 FINISH"]) expect(texts.has(text), text).toBe(true);
  });
});

describe("plinko-drop watchdog", () => {
  it("ends a Scrum Race that has not finished in time, placing everyone by how far they got", () => {
    const engine = createPlinkoDrop(people(7), 9, { watchdogMs: 6000 });
    let before = engine.standings();
    let placements = 0;
    while (!engine.finished) {
      before = engine.standings();
      placements += engine.step().filter((e) => e.type === "placement").length;
    }
    expect(engine.elapsedMs).toBeLessThanOrEqual(6000 + 17);
    expect(placements).toBe(7);
    expect(engine.speakingOrder()).toEqual(before.map((s) => s.name));
  });
});

describe("plinko-drop warm-up balls", () => {
  for (const count of [2, 3, 5, 7, 11]) {
    it(`keep the board chiming for ${count} people: it is never empty for long between GO! and the last gate`, () => {
      const engine = createPlinkoDrop(people(count), 17);
      let emptyFrames = 0;
      let longestEmptyFrames = 0;
      while (!engine.finished) {
        engine.step();
        const snapshot = engine.inspect();
        const onBoard = snapshot.warmUpBalls + snapshot.balls.filter((ball) => ball.state === "falling").length;
        emptyFrames = onBoard === 0 ? emptyFrames + 1 : 0;
        longestEmptyFrames = Math.max(longestEmptyFrames, emptyFrames);
      }
      expect(longestEmptyFrames / 60).toBeLessThan(2.5);
    });
  }

  it("never take a speaking slot: only people are placed", () => {
    const race = simulate(plinkoDrop, people(2), 5);
    expect(race.events.filter((e) => e.type === "placement")).toHaveLength(2);
    expect([...race.speakingOrder!].sort()).toEqual(people(2).map((p) => p.name).sort());
  });
});

describe("plinko-drop closing duel", () => {
  for (const count of [2, 4, 7]) {
    it(`drops the last two of ${count} people together, so the pegs settle who speaks last`, () => {
      const engine = createPlinkoDrop(people(count), 23);
      const droppedAt = new Map<string, number>();
      while (!engine.finished) {
        engine.step();
        for (const ball of engine.inspect().balls) if (ball.state !== "waiting" && !droppedAt.has(ball.name)) droppedAt.set(ball.name, engine.elapsedMs);
      }
      const lastTwo = [...droppedAt.values()].sort((a, b) => a - b).slice(-2);
      expect(lastTwo[1]! - lastTwo[0]!).toBeLessThan(400);
    });
  }

  it("lets either of two people win it: the Speaking Order is not just the drop order", () => {
    let upsets = 0;
    for (let seed = 1; seed <= 20; seed++) {
      const engine = createPlinkoDrop(people(2), seed);
      let firstDropped: string | null = null;
      while (!engine.finished) {
        engine.step();
        firstDropped ??= engine.inspect().balls.find((ball) => ball.state !== "waiting")?.name ?? null;
      }
      if (engine.speakingOrder()![0] !== firstDropped) upsets++;
    }
    expect(upsets).toBeGreaterThanOrEqual(4);
  });
});

describe("plinko-drop commentary", () => {
  it("only ever calls a lead change or an overtake between balls that are both on the board", () => {
    for (const seed of [1, 2, 3, 4]) {
      const engine = createPlinkoDrop(people(11), seed);
      while (!engine.finished) {
        const waiting = engine.inspect().balls.filter((ball) => ball.state === "waiting").map((ball) => ball.name);
        for (const event of engine.step()) {
          if (event.type !== "commentary" || (event.cue !== "lead-change" && event.cue !== "overtake")) continue;
          for (const name of event.names) expect(waiting, `${event.cue} at ${Math.round(engine.elapsedMs)} ms`).not.toContain(name);
        }
      }
    }
  });
});
