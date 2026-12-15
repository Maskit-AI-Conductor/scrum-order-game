/** 🔮 marble-pinball's own invariants: the realistic-gravity constants (ADR-0002) and a sound course. */
import { describe, expect, it } from "vitest";
import { createMarblePinball } from "../src/client/modes/marble-pinball/engine";
import { people } from "./support/simulate";

const RUNS = [
  { count: 2, seed: 101 },
  { count: 7, seed: 202 },
  { count: 11, seed: 303 },
  { count: 11, seed: 404 },
];

describe("marble-pinball physics", () => {
  it("runs at gravity 0.95 with 2 substeps per frame", () => {
    const { physics } = createMarblePinball(people(3), 1).inspect();
    expect(physics.gravityY).toBe(0.95);
    expect(physics.substepsPerFrame).toBe(2);
  });

  it("gives marbles restitution 0.18, walls 0.08 and pegs 0.25", () => {
    const snapshot = createMarblePinball(people(3), 1).inspect();
    expect(snapshot.physics).toMatchObject({ marbleRestitution: 0.18, wallRestitution: 0.08, pegRestitution: 0.25 });
    expect(snapshot.marbles.every((m) => m.restitution === 0.18)).toBe(true);
  });

  it("lays the course out as ramps, funnel, Galton pegs, bucket wheels with a seesaw gate, then the chicane", () => {
    expect(createMarblePinball(people(3), 1).inspect().course.stages).toEqual([
      "지그재그 램프", "깔때기", "갈톤 핀 숲", "버킷 휠 · 시소 게이트", "최종 시케인",
    ]);
  });

  it("has twin bucket wheels turning opposite ways, and a seesaw", () => {
    const engine = createMarblePinball(people(3), 1);
    engine.step();
    const { spinners } = engine.inspect();
    const wheels = spinners.filter((s) => s.kind === "wheel");
    expect(wheels).toHaveLength(2);
    expect(Math.sign(wheels[0]!.turnPerSubstep)).toBe(-Math.sign(wheels[1]!.turnPerSubstep));
    expect(spinners.filter((s) => s.kind === "seesaw")).toHaveLength(1);
  });

  it("moves every obstacle with an angular velocity that matches its motion, slow motion included", () => {
    const engine = createMarblePinball(people(7), 7);
    let sawSlowMotion = false;
    let previous = engine.inspect().spinners.map((s) => s.angle);
    while (!engine.finished) {
      engine.step();
      const snapshot = engine.inspect();
      sawSlowMotion ||= snapshot.slowMotion;
      snapshot.spinners.forEach((spinner, i) => {
        // What collisions see is exactly how far the obstacle turned: never a teleport.
        expect(spinner.angularVelocity).toBeCloseTo(spinner.turnPerSubstep, 10);
        // Constant-speed wheels: two equal substeps make up the frame's turn.
        if (spinner.kind === "wheel") expect(spinner.angle - previous[i]!).toBeCloseTo(2 * spinner.turnPerSubstep, 10);
        expect(Math.abs(spinner.turnPerSubstep)).toBeLessThan(0.05);
      });
      previous = snapshot.spinners.map((s) => s.angle);
    }
    expect(sawSlowMotion).toBe(true);
  });
});

describe("marble-pinball course", () => {
  for (const { count, seed } of RUNS) {
    it(`keeps ${count} marbles (seed ${seed}) inside the course, moving, and never bouncing back up it`, () => {
      const engine = createMarblePinball(people(count), seed);
      const { course } = engine.inspect();
      const deepest = new Map<string, number>();
      const stillFrames = new Map<string, number>();
      while (!engine.finished) {
        engine.step();
        for (const marble of engine.inspect().marbles) {
          if (marble.placed) continue;
          // Never lost outside the course.
          expect(marble.x, `${marble.name} x`).toBeGreaterThan(0);
          expect(marble.x, `${marble.name} x`).toBeLessThan(course.width);
          expect(marble.y, `${marble.name} y`).toBeGreaterThan(course.startY - 200);
          // Never rebounding higher than it fell: at restitution 0.18 nothing climbs back up the
          // course. The allowance covers a bucket wheel lifting a marble a part-turn.
          const low = Math.max(deepest.get(marble.name) ?? marble.y, marble.y);
          deepest.set(marble.name, low);
          expect(low - marble.y, `${marble.name} climbed back up`).toBeLessThan(45);
          // Never motionless mid-course for long.
          const still = marble.speed < 0.15 ? (stillFrames.get(marble.name) ?? 0) + 1 : 0;
          stillFrames.set(marble.name, still);
          expect(still / 60, `${marble.name} sat still at ${Math.round(marble.x)},${Math.round(marble.y)}`).toBeLessThan(4);
        }
      }
      expect(engine.elapsedMs).toBeLessThan(engine.info.watchdogMs);
    });
  }

  it("plays the photo finish in slow motion only once the leader nears the line", () => {
    const engine = createMarblePinball(people(5), 55);
    const { finishY } = engine.inspect().course;
    while (!engine.finished) {
      engine.step();
      const snapshot = engine.inspect();
      if (!snapshot.slowMotion) continue;
      const racing = snapshot.marbles.filter((m) => !m.placed).map((m) => m.y);
      const placed = snapshot.marbles.some((m) => m.placed);
      expect(placed || Math.max(...racing) > finishY - 140).toBe(true);
    }
  });
});

describe("marble-pinball watchdog", () => {
  it("ends a Scrum Race that has not finished in time, placing everyone by how far they got", () => {
    const engine = createMarblePinball(people(7), 9, { watchdogMs: 6000 });
    let before = engine.inspect();
    let placements = 0;
    while (!engine.finished) {
      before = engine.inspect();
      placements += engine.step().filter((e) => e.type === "placement").length;
    }
    expect(engine.elapsedMs).toBeLessThanOrEqual(6000 + 17);
    expect(placements).toBe(7);
    const byDepth = [...before.marbles].sort((a, b) => b.y - a.y).map((m) => m.name);
    expect(engine.speakingOrder()).toEqual(byDepth);
  });
});
