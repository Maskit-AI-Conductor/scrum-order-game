/** 🏇 track-sprint's own invariants: three ways to pace a race, zones that push and pull, a spurt and a photo finish. */
import { describe, expect, it } from "vitest";
import { createTrackSprint, type SprintSnapshot } from "../src/client/modes/track-sprint/engine";
import { people, recordingCanvas } from "./support/simulate";

type SprintRunner = SprintSnapshot["runners"][number];
const ARCHETYPES = ["front-runner", "steady", "closer"] as const;

const mean = (values: number[]) => values.reduce((sum, v) => sum + v, 0) / values.length;

/** Runs a whole Scrum Race, handing each frame's runners (and the frame before's) to `watch`. */
function watchRace(count: number, seed: number, watch: (runner: SprintRunner, before: SprintRunner, engine: ReturnType<typeof createTrackSprint>) => void) {
  const engine = createTrackSprint(people(count), seed);
  let before = engine.inspect().runners;
  while (!engine.finished) {
    engine.step();
    const now = engine.inspect().runners;
    now.forEach((runner, i) => watch(runner, before[i]!, engine));
    before = now;
  }
  return engine;
}

describe("track-sprint track", () => {
  it("gives every person a lane of their own on a 1000 m track", () => {
    const { track, runners } = createTrackSprint(people(11), 3).inspect();
    expect(track.metres).toBe(1000);
    expect(track.lanes).toHaveLength(11);
    expect(runners.map((r) => r.lane).sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    for (const runner of runners) expect(runner.metres).toBe(0);
  });

  it("lays wind zones, boost zones and hurdles in every lane, all before the last 200 m", () => {
    for (const seed of [1, 2, 3]) {
      const { track } = createTrackSprint(people(7), seed).inspect();
      for (const lane of track.lanes) {
        expect(lane.zones.some((zone) => zone.kind === "wind")).toBe(true);
        expect(lane.zones.some((zone) => zone.kind === "boost")).toBe(true);
        expect(lane.hurdles.length).toBeGreaterThanOrEqual(1);
        for (const zone of lane.zones) {
          expect(zone.from).toBeGreaterThan(0);
          expect(zone.to).toBeGreaterThan(zone.from);
          expect(zone.to).toBeLessThan(track.spurtFrom);
        }
        for (const hurdle of lane.hurdles) expect(hurdle.at > 0 && hurdle.at < track.spurtFrom).toBe(true);
      }
    }
  });

  it("draws distance markers, the last 200 m and the finish", () => {
    const { context, texts } = recordingCanvas();
    watchRace(5, 4, (_runner, _before, engine) => engine.render(context, { width: 520, height: 700 }));
    for (const text of ["100m", "500m", "900m", "🔥 LAST 200m", "🏁 FINISH"]) expect(texts.has(text), text).toBe(true);
  });
});

describe("track-sprint pacing archetypes", () => {
  it("gives each runner one of three, drawn afresh for every Scrum Race", () => {
    const seen = new Set<string>();
    const ofFirstPerson = new Set<string>();
    for (let seed = 1; seed <= 12; seed++) {
      const { runners } = createTrackSprint(people(7), seed).inspect();
      for (const runner of runners) seen.add(runner.archetype);
      ofFirstPerson.add(runners.find((r) => r.name === "배호연")!.archetype);
    }
    expect([...seen].sort()).toEqual([...ARCHETYPES].sort());
    expect(ofFirstPerson.size).toBe(3);
  });

  it("puts front-runners ahead early and brings closers home fastest", () => {
    const early: Record<string, number[]> = { "front-runner": [], steady: [], closer: [] };
    const late: Record<string, number[]> = { "front-runner": [], steady: [], closer: [] };
    for (let seed = 1; seed <= 12; seed++) {
      watchRace(9, seed, (runner, _before, engine) => {
        if (Math.abs(engine.elapsedMs - 9000) < 9) early[runner.archetype]!.push(runner.metres);
        if (!runner.placed && runner.metres > 850) late[runner.archetype]!.push(runner.speed);
      });
    }
    expect(mean(early["front-runner"]!)).toBeGreaterThan(mean(early.steady!) + 15);
    expect(mean(early.steady!)).toBeGreaterThan(mean(early.closer!) + 15);
    expect(mean(late.closer!)).toBeGreaterThan(mean(late.steady!) * 1.08);
    expect(mean(late.steady!)).toBeGreaterThan(mean(late["front-runner"]!) * 1.08);
  });

  it("lets no archetype and no lane win systematically", () => {
    const wins: Record<string, number> = { "front-runner": 0, steady: 0, closer: 0 };
    const fairShare: Record<string, number> = { "front-runner": 0, steady: 0, closer: 0 };
    const laneWins = [0, 0, 0, 0, 0, 0];
    const races = 1500;
    for (let seed = 1; seed <= races; seed++) {
      const engine = createTrackSprint(people(6), seed * 7919);
      const { runners } = engine.inspect();
      while (!engine.finished) engine.step();
      const winner = runners.find((r) => r.name === engine.speakingOrder()![0])!;
      wins[winner.archetype]!++;
      laneWins[winner.lane]!++;
      for (const runner of runners) fairShare[runner.archetype]! += 1 / runners.length;
    }
    // Each archetype should win about as often as it is drawn: a fair 500 or so each, give or take 18 (one standard deviation).
    for (const archetype of ARCHETYPES) {
      const ratio = wins[archetype]! / fairShare[archetype]!;
      expect(ratio, `${archetype}: ${wins[archetype]} wins of a fair ${fairShare[archetype]!.toFixed(0)}`).toBeGreaterThan(0.87);
      expect(ratio, `${archetype}: ${wins[archetype]} wins of a fair ${fairShare[archetype]!.toFixed(0)}`).toBeLessThan(1.13);
    }
    // A fair lane wins 250 of 1500; outside 200..300 is beyond chance (p < 0.001 a side).
    for (const count of laneWins) {
      expect(count, `lane wins: ${laneWins.join(", ")}`).toBeGreaterThanOrEqual(200);
      expect(count, `lane wins: ${laneWins.join(", ")}`).toBeLessThanOrEqual(300);
    }
  }, 120_000);
});

describe("track-sprint runners", () => {
  it("slows a runner in a wind zone and speeds one up in a boost zone", () => {
    // Speed against the same runner's speed a frame earlier, on the frame it enters or leaves a zone.
    const intoWind: number[] = [];
    const intoBoost: number[] = [];
    for (const seed of [1, 2, 3, 4]) {
      watchRace(7, seed, (runner, before) => {
        if (runner.placed || runner.stumbling || before.stumbling || before.speed === 0) return;
        if (runner.inWind && !before.inWind) intoWind.push(runner.speed / before.speed);
        if (runner.inBoost && !before.inBoost) intoBoost.push(runner.speed / before.speed);
      });
    }
    expect(intoWind.length).toBeGreaterThan(20);
    expect(intoBoost.length).toBeGreaterThan(20);
    expect(mean(intoWind)).toBeLessThan(0.85);
    expect(mean(intoBoost)).toBeGreaterThan(1.15);
  });

  it("trips some runners on hurdles, slowing them for a moment and never stopping them", () => {
    let trips = 0;
    for (const seed of [1, 2, 3, 4]) {
      watchRace(7, seed, (runner, before) => {
        if (runner.placed) return;
        if (runner.stumbling && !before.stumbling) {
          trips++;
          expect(runner.speed).toBeLessThan(before.speed * 0.7);
        }
        expect(runner.speed, `${runner.name} stuck`).toBeGreaterThan(3);
        expect(runner.metres).toBeGreaterThan(before.metres);
      });
    }
    expect(trips).toBeGreaterThan(5);
  });

  it("flares every runner into a flame spurt over the last 200 m, and not before", () => {
    const kicks: number[] = [];
    for (const seed of [1, 2, 3]) {
      watchRace(7, seed, (runner, before, engine) => {
        if (before.placed) return;
        // 1000 m of track: the last 200 m starts at 800 m.
        expect(engine.inspect().track.spurtFrom).toBe(800);
        if (before.metres < 795) expect(runner.spurting, `${runner.name} from ${before.metres.toFixed(1)}`).toBe(false);
        if (before.metres > 805) expect(runner.spurting, `${runner.name} from ${before.metres.toFixed(1)}`).toBe(true);
        if (runner.spurting && !before.spurting && !runner.stumbling && !before.stumbling) kicks.push(runner.speed / before.speed);
      });
    }
    expect(kicks.length).toBeGreaterThan(15);
    expect(Math.min(...kicks)).toBeGreaterThan(1.02);
  });
});

describe("track-sprint finish", () => {
  it("places each runner as it crosses the finish line", () => {
    const engine = createTrackSprint(people(7), 5);
    const { track } = engine.inspect();
    while (!engine.finished) {
      const events = engine.step();
      const { runners } = engine.inspect();
      for (const event of events) {
        if (event.type === "placement") expect(runners.find((r) => r.name === event.name)!.metres).toBeGreaterThanOrEqual(track.metres);
      }
    }
  });

  it("resolves a close finish as a photo finish, and shows it", () => {
    let photoFinishes = 0;
    const { context, texts } = recordingCanvas();
    for (let seed = 1; seed <= 10; seed++) {
      const engine = createTrackSprint(people(11), seed);
      while (!engine.finished) {
        const before = engine.inspect();
        const events = engine.step();
        engine.render(context, { width: 520, height: 700 });
        const photo = engine.inspect().photoFinish;
        if (!photo || photo === before.photoFinish || before.photoFinish?.atMs === photo.atMs) continue;
        photoFinishes++;
        // The two it names crossed within a few metres of each other, the first of them ahead in the Speaking Order.
        expect(photo.marginMetres).toBeGreaterThanOrEqual(0);
        expect(photo.marginMetres).toBeLessThan(4);
        const placed = events.filter((e) => e.type === "placement").map((e) => e.name);
        expect(placed).toContain(photo.first);
        const standings = engine.standings().map((s) => s.name);
        expect(standings.indexOf(photo.first)).toBeLessThan(standings.indexOf(photo.second));
        expect(events.some((e) => e.type === "commentary" && e.cue === "moment" && e.template!.includes("사진 판독"))).toBe(true);
        expect(events.some((e) => e.type === "sound" && e.cue === "slowmo")).toBe(true);
      }
      const order = engine.speakingOrder()!;
      const last = engine.inspect().photoFinish;
      if (last) expect(order.indexOf(last.first)).toBeLessThan(order.indexOf(last.second));
    }
    expect(photoFinishes).toBeGreaterThanOrEqual(3);
    expect(texts.has("📸 PHOTO FINISH")).toBe(true);
  });

  it("calls out wind, boosts, hurdles and the spurt, in Korean", () => {
    const lines: string[] = [];
    for (const seed of [1, 2, 3]) {
      const engine = createTrackSprint(people(7), seed);
      while (!engine.finished) {
        for (const event of engine.step()) if (event.type === "commentary" && event.cue === "moment") lines.push(event.template ?? "");
      }
    }
    for (const word of ["맞바람", "부스트", "허들", "200m"]) expect(lines.some((line) => line.includes(word)), word).toBe(true);
  });
});

describe("track-sprint watchdog", () => {
  it("ends a Scrum Race that has not finished in time, placing everyone by how far they got", () => {
    const engine = createTrackSprint(people(7), 9, { watchdogMs: 6000 });
    let before = engine.inspect();
    let placements = 0;
    while (!engine.finished) {
      before = engine.inspect();
      placements += engine.step().filter((e) => e.type === "placement").length;
    }
    expect(engine.elapsedMs).toBeLessThanOrEqual(6000 + 17);
    expect(placements).toBe(7);
    const byDistance = [...before.runners].sort((a, b) => b.metres - a.metres);
    engine.speakingOrder()!.forEach((name, i) => {
      const actual = byDistance.find((r) => r.name === name)!;
      // One frame of running separates the snapshot from the ruling, so near-ties may swap.
      expect(Math.abs(actual.metres - byDistance[i]!.metres), `${name} at slot ${i + 1}`).toBeLessThan(2);
    });
    // Nobody reached the line, so nothing goes to the photo, however close together they were.
    expect(engine.inspect().photoFinish).toBeNull();
  });
});
