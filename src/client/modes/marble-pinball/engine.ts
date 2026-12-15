/**
 * 🔮 리얼 마블 핀볼: glass marbles under real gravity (ADR-0002).
 * Matter.js at gravity 0.95 and restitution 0.18, two substeps per frame, and moving obstacles
 * that are turned with a matching angular velocity so they hit marbles as hard as they move.
 */

import Matter from "matter-js";
import { STEP_MS, type EngineEvent, type GameEngine, type GameMode, type Racer, type Standing } from "../../engine/contract";
import {
  createRealGravityWorld,
  marbleBody,
  nudgeIfStalled,
  spinnerSnapshots,
  turnSpinners,
  type SpinnerSnapshot,
  type Stallable,
} from "../../engine/marble-kit";
import { createNarrator } from "../../engine/narrator";
import { GAME_MODE_CATALOG } from "../../engine/registry";
import { createRng, shuffled } from "../../engine/rng";
import { COURSE_WIDTH, MARBLE_RADIUS, PHYSICS, buildCourse, type Course } from "./course";
import { createRenderer } from "./render";

const { Engine, Composite, Events } = Matter;

/** The photo finish: the leader's last stretch runs in slow motion, once. */
const SLOWMO_DISTANCE = 96;
const SLOWMO_SCALE = 0.35;
const SLOWMO_FRAMES = 54;
const CLOSE_FINISH_DISTANCE = 44;
const MAX_SOUNDS_PER_FRAME = 3;

export interface Marble extends Stallable {
  racer: Racer;
  slot: number | null;
}

/** A read-only look inside a marble Scrum Race, for drawing and for the physics invariants. */
export interface MarbleSnapshot {
  physics: { gravityY: number; substepsPerFrame: number; marbleRestitution: number; wallRestitution: number; pegRestitution: number };
  course: { width: number; startY: number; finishY: number; stages: string[] };
  marbles: { name: string; x: number; y: number; speed: number; placed: boolean; restitution: number }[];
  spinners: SpinnerSnapshot[];
  slowMotion: boolean;
}

export interface MarbleEngine extends GameEngine {
  inspect(): MarbleSnapshot;
}

export const marblePinballInfo = GAME_MODE_CATALOG["marble-pinball"];

export function createMarblePinball(
  people: readonly Racer[],
  seed: number,
  options: { watchdogMs?: number } = {},
): MarbleEngine {
  const info = { ...marblePinballInfo, watchdogMs: options.watchdogMs ?? marblePinballInfo.watchdogMs };
  const rng = createRng(seed);
  const course: Course = buildCourse(rng());
  const physics = createRealGravityWorld();
  Composite.add(physics.world, course.bodies);

  // Start positions are shuffled by the seed, so no name or lobby position carries an advantage.
  const slots = course.startSlots(people.length);
  const marbles: Marble[] = shuffled(people, rng).map((racer, i) => {
    const slot = slots[i]!;
    const body = marbleBody(slot.x + (rng() - 0.5) * 2, slot.y, MARBLE_RADIUS, PHYSICS.marbleRestitution);
    return { racer, body, slot: null, stalledMs: 0, nudges: 0 };
  });
  Composite.add(physics.world, marbles.map((m) => m.body));
  const byBody = new Map(marbles.map((m) => [m.body.id, m]));

  const narrator = createNarrator();
  const span = course.finishY - course.startY;
  let simulatedMs = 0;
  let elapsedMs = 0;
  let placedCount = 0;
  let stageReached = 0;
  let slowmoFramesLeft = 0;
  let slowmoUsed = false;
  let lastTurns = course.spinners.map(() => 0);
  let pending: EngineEvent[] = [];
  let soundsThisFrame = 0;

  Events.on(physics, "collisionStart", (event) => {
    for (const pair of event.pairs) {
      const marble = byBody.get(pair.bodyA.id) ?? byBody.get(pair.bodyB.id);
      if (!marble || soundsThisFrame >= MAX_SOUNDS_PER_FRAME) continue;
      const other = marble.body === pair.bodyA ? pair.bodyB : pair.bodyA;
      const speed = marble.body.speed;
      if (other.label === "peg") {
        soundsThisFrame++;
        pending.push({ type: "sound", cue: "peg", intensity: Math.min(1, 0.25 + speed / 8), pitch: other.position.x / COURSE_WIDTH });
      } else if (speed > 2.2) {
        soundsThisFrame++;
        pending.push({ type: "sound", cue: "impact", intensity: Math.min(1, speed / 9) });
      }
    }
  });

  const progressOf = (marble: Marble) =>
    marble.slot !== null ? 1 : Math.max(0, Math.min(0.999, (marble.body.position.y - course.startY) / span));

  function standings(): Standing[] {
    const placed = marbles.filter((m) => m.slot !== null).sort((a, b) => a.slot! - b.slot!);
    const racing = marbles.filter((m) => m.slot === null).sort((a, b) => b.body.position.y - a.body.position.y);
    return [...placed, ...racing].map((m) => ({ name: m.racer.name, progress: progressOf(m), slot: m.slot }));
  }

  function place(marble: Marble) {
    marble.slot = ++placedCount;
    Composite.remove(physics.world, marble.body);
    pending.push({ type: "placement", name: marble.racer.name, slot: marble.slot, atMs: elapsedMs });
    pending.push({ type: "sound", cue: "finish", intensity: marble.slot === 1 ? 1 : 0.6, pitch: Math.min(1, marble.slot / marbles.length) });
  }

  function crossFinishLine() {
    const crossing = marbles
      .filter((m) => m.slot === null && m.body.position.y >= course.finishY)
      .sort((a, b) => b.body.position.y - a.body.position.y);
    crossing.forEach((marble, i) => {
      place(marble);
      // Whoever is right behind: crossing in this same substep, or just short of the line.
      const chaser =
        crossing[i + 1] ??
        marbles
          .filter((m) => m.slot === null && course.finishY - m.body.position.y < CLOSE_FINISH_DISTANCE)
          .sort((a, b) => b.body.position.y - a.body.position.y)[0];
      if (chaser) pending.push({ type: "commentary", cue: "close-finish", names: [marble.racer.name, chaser.racer.name] });
    });
  }

  function nudgeStalled() {
    for (const marble of marbles) if (marble.slot === null) nudgeIfStalled(marble, COURSE_WIDTH);
  }

  function narrate() {
    const leader = marbles.filter((m) => m.slot === null).sort((a, b) => b.body.position.y - a.body.position.y)[0];
    if (!leader) return;
    const next = course.stages[stageReached + 1];
    if (next && placedCount === 0 && leader.body.position.y >= next.y) {
      stageReached++;
      pending.push({ type: "commentary", cue: "moment", names: [leader.racer.name], template: next.line });
      pending.push({ type: "sound", cue: "whoosh", intensity: 0.5 });
    }
    if (!slowmoUsed && placedCount === 0 && course.finishY - leader.body.position.y < SLOWMO_DISTANCE) {
      slowmoUsed = true;
      slowmoFramesLeft = SLOWMO_FRAMES;
      pending.push({ type: "sound", cue: "slowmo", intensity: 0.8 });
      pending.push({ type: "commentary", cue: "moment", names: [leader.racer.name], template: "결승선 코앞! {0:이/가} 가장 먼저 들어옵니까?!" });
    }
    pending.push(...narrator.update(standings(), elapsedMs));
  }

  function resolveByProgress() {
    const racing = marbles.filter((m) => m.slot === null).sort((a, b) => b.body.position.y - a.body.position.y);
    for (const marble of racing) place(marble);
  }

  const engine: MarbleEngine = {
    info,
    get elapsedMs() {
      return elapsedMs;
    },
    get finished() {
      return placedCount === marbles.length;
    },
    step() {
      if (engine.finished) return [];
      pending = [];
      soundsThisFrame = 0;
      physics.timing.timeScale = slowmoFramesLeft > 0 ? SLOWMO_SCALE : 1;
      if (slowmoFramesLeft > 0) slowmoFramesLeft--;
      for (let i = 0; i < PHYSICS.substepsPerFrame; i++) {
        simulatedMs += PHYSICS.substepMs * physics.timing.timeScale;
        lastTurns = turnSpinners(course.spinners, simulatedMs);
        Engine.update(physics, PHYSICS.substepMs);
        crossFinishLine();
      }
      elapsedMs += STEP_MS;
      nudgeStalled();
      narrate();
      if (!engine.finished && elapsedMs >= info.watchdogMs) resolveByProgress();
      return pending;
    },
    standings,
    speakingOrder() {
      if (!engine.finished) return null;
      return [...marbles].sort((a, b) => a.slot! - b.slot!).map((m) => m.racer.name);
    },
    render(ctx, viewport) {
      renderer.draw(ctx, viewport);
    },
    inspect() {
      return {
        physics: {
          gravityY: physics.gravity.y,
          substepsPerFrame: PHYSICS.substepsPerFrame,
          marbleRestitution: PHYSICS.marbleRestitution,
          wallRestitution: PHYSICS.wallRestitution,
          pegRestitution: PHYSICS.pegRestitution,
        },
        course: { width: COURSE_WIDTH, startY: course.startY, finishY: course.finishY, stages: course.stages.map((s) => s.name) },
        marbles: marbles.map((m) => ({
          name: m.racer.name,
          x: m.body.position.x,
          y: m.body.position.y,
          speed: m.body.speed,
          placed: m.slot !== null,
          restitution: m.body.restitution,
        })),
        spinners: spinnerSnapshots(course.spinners, lastTurns),
        slowMotion: slowmoFramesLeft > 0,
      };
    },
  };

  const renderer = createRenderer({
    course,
    marbles,
    stage: () => stageReached,
    slowMotion: () => slowmoFramesLeft > 0,
  });
  return engine;
}

export const marblePinball: GameMode = {
  info: marblePinballInfo,
  create: (people, seed) => createMarblePinball(people, seed),
};
