/** 🎈 balloon-ascent's own invariants: buoyancy that lifts, air that pushes, a sky that darkens. */
import { describe, expect, it } from "vitest";
import { createBalloonAscent } from "../src/client/modes/balloon-ascent/engine";
import { people } from "./support/simulate";

const RUNS = [
  { count: 2, seed: 101 },
  { count: 7, seed: 202 },
  { count: 11, seed: 303 },
  { count: 11, seed: 404 },
];

const mean = (values: number[]) => values.reduce((sum, v) => sum + v, 0) / values.length;

describe("balloon-ascent sky", () => {
  it("lifts everywhere, and harder inside a thermal", () => {
    const { sky } = createBalloonAscent(people(3), 1).inspect();
    expect(sky.thermals.length).toBeGreaterThanOrEqual(4);
    for (const thermal of sky.thermals) {
      const altitude = (thermal.from + thermal.to) / 2;
      const inside = thermal.xAt(0);
      const outside = inside > sky.width / 2 ? inside - 200 : inside + 200;
      expect(sky.liftAt(outside, altitude, 0)).toBeGreaterThan(0);
      expect(sky.liftAt(inside, altitude, 0)).toBeGreaterThan(sky.liftAt(outside, altitude, 0) * 1.4);
    }
  });

  it("blows crosswinds sideways in bands, each in its own direction", () => {
    const { sky } = createBalloonAscent(people(3), 1).inspect();
    expect(sky.crosswinds.length).toBeGreaterThanOrEqual(3);
    expect(new Set(sky.crosswinds.map((wind) => wind.direction)).size).toBe(2);
    for (const wind of sky.crosswinds) {
      for (const atMs of [0, 700, 5000]) {
        expect(Math.sign(sky.windAt((wind.from + wind.to) / 2, atMs))).toBe(wind.direction);
      }
    }
    expect(sky.windAt(sky.launchAltitude, 0)).toBe(0);
  });

  it("grades the backdrop from sky through clouds and sunset to the stratosphere", () => {
    const { sky } = createBalloonAscent(people(3), 1).inspect();
    expect(sky.layers).toEqual(["하늘", "구름", "노을 폭풍", "성층권"]);
    const ground = sky.backdropAt(0);
    const top = sky.backdropAt(1);
    expect(ground.layer).toBe("하늘");
    expect(top.layer).toBe("성층권");
    expect(ground.top).not.toBe(top.top);
    // Sky blue at launch, near black at the finish tape.
    const brightness = (hex: string) => parseInt(hex.slice(1, 3), 16) + parseInt(hex.slice(3, 5), 16) + parseInt(hex.slice(5, 7), 16);
    expect(brightness(ground.top)).toBeGreaterThan(350);
    expect(brightness(top.top)).toBeLessThan(80);
  });
});

describe("balloon-ascent balloons", () => {
  it("lets a balloon in a thermal out-climb one outside it", () => {
    const inside: number[] = [];
    const outside: number[] = [];
    for (const seed of [1, 2, 3]) {
      const engine = createBalloonAscent(people(7), seed);
      while (!engine.finished) {
        engine.step();
        for (const balloon of engine.inspect().balloons) {
          if (balloon.placed || balloon.inStorm || balloon.inFlock) continue;
          (balloon.inThermal ? inside : outside).push(balloon.climb);
        }
      }
    }
    expect(inside.length).toBeGreaterThan(300);
    expect(outside.length).toBeGreaterThan(300);
    expect(mean(inside)).toBeGreaterThan(mean(outside) * 1.2);
  });

  it("pushes balloons sideways the way each crosswind blows", () => {
    const pushes: number[] = [];
    for (const seed of [1, 2, 3]) {
      const engine = createBalloonAscent(people(7), seed);
      const { sky } = engine.inspect();
      while (!engine.finished) {
        engine.step();
        for (const balloon of engine.inspect().balloons) {
          if (balloon.placed) continue;
          const wind = sky.crosswinds.find((w) => balloon.altitude > w.from + 60 && balloon.altitude < w.to - 60);
          if (wind) pushes.push(balloon.vx * wind.direction);
        }
      }
    }
    expect(pushes.length).toBeGreaterThan(300);
    expect(mean(pushes)).toBeGreaterThan(15);
  });

  it("makes balloons wobble in the storm far more than in clear air", () => {
    const stormy: number[] = [];
    const clear: number[] = [];
    const engine = createBalloonAscent(people(7), 4);
    while (!engine.finished) {
      engine.step();
      for (const balloon of engine.inspect().balloons) {
        if (balloon.placed) continue;
        (balloon.inStorm ? stormy : clear).push(balloon.wobble);
      }
    }
    expect(stormy.length).toBeGreaterThan(100);
    expect(mean(stormy)).toBeGreaterThan(mean(clear) * 3);
  });

  it("slows a balloon that a bird flock crosses, and lets it climb on", () => {
    const held: number[] = [];
    const free: number[] = [];
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const engine = createBalloonAscent(people(11), seed);
      while (!engine.finished) {
        engine.step();
        for (const balloon of engine.inspect().balloons) {
          if (balloon.placed || balloon.inStorm) continue;
          (balloon.inFlock ? held : free).push(balloon.climb);
        }
      }
      expect(engine.elapsedMs).toBeLessThan(engine.info.watchdogMs);
    }
    expect(held.length).toBeGreaterThan(20);
    expect(mean(held)).toBeLessThan(mean(free));
  });

  for (const { count, seed } of RUNS) {
    it(`keeps ${count} balloons (seed ${seed}) inside the play area, always rising`, () => {
      const engine = createBalloonAscent(people(count), seed);
      const { sky } = engine.inspect();
      const highest = new Map<string, number>();
      while (!engine.finished) {
        engine.step();
        for (const balloon of engine.inspect().balloons) {
          if (balloon.placed) continue;
          expect(balloon.x - sky.balloonRadius, `${balloon.name} left edge`).toBeGreaterThanOrEqual(0);
          expect(balloon.x + sky.balloonRadius, `${balloon.name} right edge`).toBeLessThanOrEqual(sky.width);
          expect(balloon.altitude, `${balloon.name} below the launchpad`).toBeGreaterThanOrEqual(sky.launchAltitude);
          // Buoyancy only ever lifts: a balloon may be held back, never dropped.
          const peak = Math.max(highest.get(balloon.name) ?? balloon.altitude, balloon.altitude);
          highest.set(balloon.name, peak);
          expect(peak - balloon.altitude, `${balloon.name} sank`).toBeLessThan(0.01);
        }
      }
      expect(engine.elapsedMs).toBeLessThan(engine.info.watchdogMs);
    });
  }

  it("darkens the backdrop as the leader climbs, reaching the stratosphere before anyone finishes", () => {
    const engine = createBalloonAscent(people(5), 8);
    const layers: string[] = [];
    let previous = engine.inspect().atmosphere;
    expect(previous).toBeLessThan(0.05);
    let atFirstPlacement: number | null = null;
    while (!engine.finished) {
      const events = engine.step();
      const snapshot = engine.inspect();
      expect(snapshot.atmosphere).toBeGreaterThanOrEqual(previous);
      previous = snapshot.atmosphere;
      if (layers.at(-1) !== snapshot.backdrop.layer) layers.push(snapshot.backdrop.layer);
      if (atFirstPlacement === null && events.some((e) => e.type === "placement")) atFirstPlacement = snapshot.atmosphere;
    }
    expect(layers).toEqual(["하늘", "구름", "노을 폭풍", "성층권"]);
    expect(atFirstPlacement).toBeGreaterThan(0.95);
  });
});

describe("balloon-ascent finish", () => {
  it("places each balloon as it breaks the finish tape", () => {
    const engine = createBalloonAscent(people(7), 5);
    const { sky } = engine.inspect();
    while (!engine.finished) {
      const events = engine.step();
      const snapshot = engine.inspect();
      for (const event of events) {
        if (event.type !== "placement") continue;
        expect(snapshot.balloons.find((b) => b.name === event.name)!.altitude).toBeGreaterThanOrEqual(sky.finishAltitude);
      }
    }
  });

  it("calls out thermals, the storm and the stratosphere, in Korean", () => {
    const lines: string[] = [];
    for (const seed of [1, 2, 3]) {
      const engine = createBalloonAscent(people(7), seed);
      while (!engine.finished) {
        for (const event of engine.step()) if (event.type === "commentary" && event.cue === "moment") lines.push(event.template ?? "");
      }
    }
    for (const word of ["상승 기류", "폭풍", "성층권"]) expect(lines.some((line) => line.includes(word)), word).toBe(true);
  });
});

describe("balloon-ascent watchdog", () => {
  it("ends a Scrum Race that has not finished in time, placing everyone by how high they got", () => {
    const engine = createBalloonAscent(people(7), 9, { watchdogMs: 6000 });
    let before = engine.inspect();
    let placements = 0;
    while (!engine.finished) {
      before = engine.inspect();
      placements += engine.step().filter((e) => e.type === "placement").length;
    }
    expect(engine.elapsedMs).toBeLessThanOrEqual(6000 + 17);
    expect(placements).toBe(7);
    const byHeight = [...before.balloons].sort((a, b) => b.altitude - a.altitude);
    engine.speakingOrder()!.forEach((name, i) => {
      const actual = byHeight.find((b) => b.name === name)!;
      // One frame of climb separates the snapshot from the ruling, so near-ties may swap.
      expect(Math.abs(actual.altitude - byHeight[i]!.altitude), `${name} at slot ${i + 1}`).toBeLessThan(8);
    });
  });
});
