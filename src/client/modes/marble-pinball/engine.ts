/**
 * 🔮 리얼 마블 핀볼: glass marbles under real gravity (ADR-0002).
 * Matter.js at gravity 0.95 and restitution 0.18, two substeps per frame, and moving obstacles
 * that are turned with a matching angular velocity so they hit marbles as hard as they move.
 */

import Matter from "matter-js";
import { STEP_MS, type EngineEvent, type GameEngine, type GameMode, type Racer, type Standing } from "../../engine/contract";
import { createNarrator } from "../../engine/narrator";
import { GAME_MODE_CATALOG } from "../../engine/registry";
import { createRng, shuffled } from "../../engine/rng";
import { COURSE_WIDTH, MARBLE_RADIUS, PHYSICS, buildCourse, type Course } from "./course";
import { createRenderer } from "./render";

const { Engine, Bodies, Body, Composite, Events } = Matter;

/** A marble slower than this (px per frame) is treated as not moving. */
const STALL_SPEED = 0.15;
/** How long a marble may sit still before a gentle sideways nudge. */
const STALL_MS = 2500;
const NUDGE_SPEED = 1.1;
/** The photo finish: the leader's last stretch runs in slow motion, once. */
const SLOWMO_DISTANCE = 96;
const SLOWMO_SCALE = 0.35;
const SLOWMO_FRAMES = 54;
const CLOSE_FINISH_DISTANCE = 44;
const MAX_SOUNDS_PER_FRAME = 3;
const MARBLE_SIDES = 40;

export interface Marble {
  racer: Racer;
  body: Matter.Body;
  slot: number | null;
  stalledMs: number;
  nudges: number;
}

/** A read-only look inside a marble Scrum Race, for drawing and for the physics invariants. */
export interface MarbleSnapshot {
  physics: { gravityY: number; substepsPerFrame: number; marbleRestitution: number; wallRestitution: number; pegRestitution: number };
  course: { width: number; startY: number; finishY: number; stages: string[] };
  marbles: { name: string; x: number; y: number; speed: number; placed: boolean; restitution: number }[];
  /** `turnPerSubstep` is how far it actually turned; `angularVelocity` is what collisions see. */
  spinners: { kind: string; angle: number; turnPerSubstep: number; angularVelocity: number }[];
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
  const physics = Engine.create({ gravity: { x: 0, y: PHYSICS.gravityY, scale: 0.001 } });
  physics.positionIterations = 8;
  physics.velocityIterations = 6;
  Composite.add(physics.world, course.bodies);

  // Start positions are shuffled by the seed, so no name or lobby position carries an advantage.
  const slots = course.startSlots(people.length);
  const marbles: Marble[] = shuffled(people, rng).map((racer, i) => {
    const slot = slots[i]!;
    // Matter gives a circle this small only 10 sides, and a decagon will not roll down a shallow
    // ramp. Build the marble as a many-sided polygon so it behaves as the sphere it is drawn as.
    const body = Bodies.polygon(slot.x + (rng() - 0.5) * 2, slot.y, MARBLE_SIDES, MARBLE_RADIUS, {
      restitution: PHYSICS.marbleRestitution,
      friction: 0,
      frictionStatic: 0,
      frictionAir: 0.006,
      density: 0.002,
      label: "marble",
    });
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

  /** Turn each moving obstacle to where it belongs now, with the angular velocity of that turn. */
  function turnSpinners() {
    lastTurns = course.spinners.map((spinner) => {
      const turn = spinner.angleAt(simulatedMs) - spinner.body.angle;
      Body.setAngle(spinner.body, spinner.body.angle + turn);
      Body.setAngularVelocity(spinner.body, turn);
      return turn;
    });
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
    for (const marble of marbles) {
      if (marble.slot !== null) continue;
      marble.stalledMs = marble.body.speed < STALL_SPEED ? marble.stalledMs + STEP_MS : 0;
      if (marble.stalledMs <= STALL_MS) continue;
      // Gentle and sideways only: enough to roll off whatever it balanced on, alternating sides.
      const direction = (marble.nudges++ + (marble.body.position.x < COURSE_WIDTH / 2 ? 0 : 1)) % 2 === 0 ? 1 : -1;
      Body.setVelocity(marble.body, { x: direction * NUDGE_SPEED, y: marble.body.velocity.y });
      marble.stalledMs = 0;
    }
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
        turnSpinners();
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
        spinners: course.spinners.map((spinner, i) => ({
          kind: spinner.kind,
          angle: spinner.body.angle,
          turnPerSubstep: lastTurns[i]!,
          // What the collision solver reads: the angle moved since the previous substep.
          angularVelocity: spinner.body.angle - (spinner.body as Matter.Body & { anglePrev: number }).anglePrev,
        })),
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
