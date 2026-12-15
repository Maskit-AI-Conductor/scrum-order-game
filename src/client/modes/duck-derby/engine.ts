/**
 * 🦆 급류 덕 더비: ducks carried down a river by its current (ADR-0002: a purpose-built
 * simulation, no physics engine). A duck takes on the water's velocity where it floats, paddles
 * a little of its own accord, and steers around logs; nothing ever bounces.
 */

import { STEP_MS, type EngineEvent, type GameEngine, type GameMode, type Racer } from "../../engine/contract";
import { clamp, createCueGate, createPaceKeeper, createWander, separate, wander, type Wander } from "../../engine/drift";
import { createLedger, type Entrant } from "../../engine/ledger";
import { createNarrator } from "../../engine/narrator";
import { GAME_MODE_CATALOG } from "../../engine/registry";
import { createRng, shuffled } from "../../engine/rng";
import { DUCK_RADIUS, RIVER_WIDTH, buildRiver, nearestOnSpine, type Obstacle, type River, type Vec } from "./river";
import { createRenderer } from "./render";

const DT = STEP_MS / 1000;
/** The back-marker is carried over the waterfall at about this time. */
const TARGET_END_MS = 27_500;
const CRUISE_SPEED = 165;
/** How strongly a duck paddles sideways on its own, px per second. */
const PADDLE = 46;
/** Ducks like fast water: a faint pull back toward the jet stream, far weaker than their paddling whim. */
const JET_LURE = 0.22;
const JET_LURE_MAX = 26;
/** How quickly a duck takes on the water's velocity: sideways, then downstream. */
const GRIP_ACROSS = 0.14;
const GRIP_DOWN = 0.1;
/** A duck starts easing around a log from this far off, looking this far ahead. */
const AVOID_RANGE = 58;
const AVOID_SPEED = 175;
const LOOK_AHEAD_S = 0.4;
/** A duck keeps this clear of the banks. */
const BANK_MARGIN = 30;
const ORBIT_RADIUS = 15;
const ORBIT_TURN = 5.2;
/** After a vortex lets a duck go, none can take it again this soon. */
const RELEASE_GRACE_MS = 1500;
const STALL_SPEED = 12;
const STALL_MS = 900;
const DODGE_MS = 700;
const WAKE_EVERY_FRAMES = 5;
export const WAKE_LIFE_MS = 900;
const CLOSE_FINISH_DISTANCE = 44;
/** The pile-up of water ahead of a log: how deep it is, and how much closing speed it takes off per frame. */
const CUSHION = 22;
const CUSHION_DRAG = 0.3;

const TRAPPED_LINES = ["{0:이/가} 소용돌이에 휘말렸습니다!", "아앗, {0:이/가} 소용돌이에 갇혀 빙글빙글!"];
const ESCAPED_LINE = "{0:이/가} 소용돌이를 빠져나옵니다!";

export interface Ripple extends Vec {
  bornMs: number;
}

export interface Duck extends Entrant, Vec {
  vx: number;
  vy: number;
  paddle: Wander;
  /** Which way it goes round an obstacle it meets dead centre. */
  lean: 1 | -1;
  /** The vortex holding it, if any. */
  trap: { vortex: number; angle: number; orbit: number; leftMs: number } | null;
  /** Vortices it has already been through: each takes a duck once. */
  escaped: Set<number>;
  graceUntilMs: number;
  stalledMs: number;
  dodgeUntilMs: number;
  wake: Ripple[];
  placedAtMs: number | null;
}

/** A read-only look inside a duck Scrum Race, for the river's own invariants. */
export interface DuckSnapshot {
  river: Pick<River, "startY" | "finishY" | "obstacles" | "vortices" | "banksAt" | "jetAt" | "flowAt" | "speedAt"> & {
    width: number;
    duckRadius: number;
    reaches: string[];
  };
  ducks: { name: string; x: number; y: number; vx: number; vy: number; placed: boolean; trapped: boolean; inJet: boolean; wake: Vec[] }[];
  /** How hard the current is running against its usual strength. */
  surge: number;
}

export interface DuckEngine extends GameEngine {
  inspect(): DuckSnapshot;
}

export const duckDerbyInfo = GAME_MODE_CATALOG["duck-derby"];

export function createDuckDerby(people: readonly Racer[], seed: number, options: { watchdogMs?: number } = {}): DuckEngine {
  const info = { ...duckDerbyInfo, watchdogMs: options.watchdogMs ?? duckDerbyInfo.watchdogMs };
  const rng = createRng(seed);
  const river = buildRiver(rng);

  // Start positions are shuffled by the seed, so no name or lobby position carries an advantage.
  const slots = river.startSlots(people.length);
  const ducks: Duck[] = shuffled(people, rng).map((racer, i) => ({
    racer,
    slot: null,
    x: slots[i]!.x,
    y: slots[i]!.y,
    vx: 0,
    vy: 0,
    paddle: createWander(),
    lean: rng() < 0.5 ? -1 : 1,
    trap: null,
    escaped: new Set(),
    graceUntilMs: 0,
    stalledMs: 0,
    dodgeUntilMs: 0,
    wake: [],
    placedAtMs: null,
  }));

  const span = river.finishY - river.startY;
  const ledger = createLedger(ducks, { span, covered: (duck) => duck.y - river.startY, closeFinishDistance: CLOSE_FINISH_DISTANCE });
  const pace = createPaceKeeper({ targetEndMs: TARGET_END_MS, cruiseSpeed: CRUISE_SPEED, min: 0.75, max: 1.8 });
  const narrator = createNarrator();
  const vortexCue = createCueGate(2600);
  let elapsedMs = 0;
  let frame = 0;
  let reachEntered = 0;
  let pending: EngineEvent[] = [];

  /** The sideways speed that eases a duck around whatever lies ahead of it. */
  function steerAround(duck: Duck): number {
    const aheadX = duck.x + duck.vx * LOOK_AHEAD_S;
    const aheadY = duck.y + duck.vy * LOOK_AHEAD_S;
    let steer = 0;
    for (const obstacle of river.obstacles) {
      const clearance = obstacle.radius + DUCK_RADIUS;
      const here = nearestOnSpine(obstacle, duck.x, duck.y);
      // Already drifting past it.
      if (here.y < duck.y - clearance) continue;
      const ahead = nearestOnSpine(obstacle, aheadX, aheadY);
      const gap = Math.min(Math.hypot(duck.x - here.x, duck.y - here.y), Math.hypot(aheadX - ahead.x, aheadY - ahead.y)) - clearance;
      if (gap > AVOID_RANGE) continue;
      const urgency = 1 - Math.max(0, gap) / AVOID_RANGE;
      steer += passingSide(duck, obstacle) * urgency * urgency * AVOID_SPEED;
    }
    return clamp(steer, -AVOID_SPEED, AVOID_SPEED);
  }

  /** Which way round: toward a log's downstream end unless the duck is well over to the other. */
  function passingSide(duck: Duck, obstacle: Obstacle): 1 | -1 {
    const upstreamEnd = obstacle.a.y <= obstacle.b.y ? obstacle.a : obstacle.b;
    const middle = (obstacle.a.x + obstacle.b.x) / 2;
    const divide = middle + (upstreamEnd.x - middle) * 0.6;
    if (Math.abs(duck.x - divide) < 3) return duck.lean;
    return duck.x > divide ? 1 : -1;
  }

  function drift(duck: Duck) {
    const flow = river.flowAt(duck.x, duck.y);
    const { left, right } = river.banksAt(duck.y);
    const room = Math.min(duck.x - left, right - duck.x);
    const awayFromBank = room < BANK_MARGIN ? (duck.x - left < right - duck.x ? 1 : -1) * (BANK_MARGIN - room) * 6 : 0;
    const dodge = elapsedMs < duck.dodgeUntilMs ? duck.lean * AVOID_SPEED : 0;
    const lure = clamp((river.jetAt(duck.y) - duck.x) * JET_LURE, -JET_LURE_MAX, JET_LURE_MAX);
    const across = flow.x * pace.scale + wander(duck.paddle, elapsedMs, rng, PADDLE) + lure + steerAround(duck) + awayFromBank + dodge;
    duck.vx += (across - duck.vx) * GRIP_ACROSS;
    duck.vy += (flow.y * pace.scale - duck.vy) * GRIP_DOWN;
    duck.x += duck.vx * DT;
    duck.y += duck.vy * DT;

    // Held against something with no way round showing: paddle off to one side for a moment.
    duck.stalledMs = duck.vy < STALL_SPEED ? duck.stalledMs + STEP_MS : 0;
    if (duck.stalledMs > STALL_MS) {
      duck.lean = duck.x < (left + right) / 2 ? 1 : -1;
      duck.dodgeUntilMs = elapsedMs + DODGE_MS;
      duck.stalledMs = 0;
    }
  }

  function spin(duck: Duck) {
    const trap = duck.trap!;
    const vortex = river.vortices[trap.vortex]!;
    trap.leftMs -= STEP_MS;
    trap.angle += vortex.spin * ORBIT_TURN * DT;
    trap.orbit += (ORBIT_RADIUS - trap.orbit) * 0.08;
    const x = vortex.x + Math.cos(trap.angle) * trap.orbit;
    const y = vortex.y + Math.sin(trap.angle) * trap.orbit;
    duck.vx = (x - duck.x) / DT;
    duck.vy = (y - duck.y) / DT;
    duck.x = x;
    duck.y = y;
    if (trap.leftMs > 0) return;
    // Let go: the vortex hands the duck back to the current, heading downstream.
    duck.trap = null;
    duck.escaped.add(trap.vortex);
    duck.graceUntilMs = elapsedMs + RELEASE_GRACE_MS;
    duck.vx *= 0.4;
    duck.vy = CRUISE_SPEED * 0.6;
    pending.push({ type: "sound", cue: "whoosh", intensity: 0.35 });
    if (vortexCue(elapsedMs)) pending.push({ type: "commentary", cue: "moment", names: [duck.racer.name], template: ESCAPED_LINE });
  }

  /**
   * Water piles up ahead of a log, so a duck closing on one loses that speed over several frames
   * and arrives gently. If it still drifts in, it is slid back out. It never rebounds.
   */
  function keepClear(duck: Duck) {
    for (const obstacle of river.obstacles) {
      const nearest = nearestOnSpine(obstacle, duck.x, duck.y);
      const dx = duck.x - nearest.x;
      const dy = duck.y - nearest.y;
      const distance = Math.hypot(dx, dy);
      const clearance = obstacle.radius + DUCK_RADIUS;
      if (distance >= clearance + CUSHION) continue;
      const nx = distance > 0.001 ? dx / distance : duck.lean;
      const ny = distance > 0.001 ? dy / distance : 0;
      const closing = -(duck.vx * nx + duck.vy * ny);
      if (closing > 0) {
        const shed = closing * (distance < clearance ? 1 : CUSHION_DRAG);
        duck.vx += shed * nx;
        duck.vy += shed * ny;
      }
      if (distance < clearance) {
        duck.x = nearest.x + nx * clearance;
        duck.y = nearest.y + ny * clearance;
      }
    }
    const { left, right } = river.banksAt(duck.y);
    duck.x = clamp(duck.x, left + DUCK_RADIUS, right - DUCK_RADIUS);
  }

  function catchInVortex(duck: Duck) {
    if (elapsedMs < duck.graceUntilMs) return;
    const index = river.vortices.findIndex((v, i) => !duck.escaped.has(i) && Math.hypot(duck.x - v.x, duck.y - v.y) < v.core);
    if (index === -1) return;
    const vortex = river.vortices[index]!;
    duck.trap = {
      vortex: index,
      angle: Math.atan2(duck.y - vortex.y, duck.x - vortex.x),
      orbit: Math.hypot(duck.x - vortex.x, duck.y - vortex.y),
      leftMs: 1300 + rng() * 1100,
    };
    pending.push({ type: "sound", cue: "whoosh", intensity: 0.6 });
    if (vortexCue(elapsedMs)) {
      const template = TRAPPED_LINES[Math.floor(rng() * TRAPPED_LINES.length)]!;
      pending.push({ type: "commentary", cue: "moment", names: [duck.racer.name], template });
    }
  }

  function leaveWake(duck: Duck) {
    if (frame % WAKE_EVERY_FRAMES === 0) duck.wake.push({ x: duck.x, y: duck.y, bornMs: elapsedMs });
    while (duck.wake.length > 0 && elapsedMs - duck.wake[0]!.bornMs > WAKE_LIFE_MS) duck.wake.shift();
  }

  function goOverTheFalls(fallen: readonly Duck[]) {
    for (const duck of fallen) {
      duck.placedAtMs = elapsedMs;
      pending.push({ type: "sound", cue: "splash", intensity: duck.slot === 1 ? 1 : 0.7 });
    }
  }

  function narrate() {
    const leader = ledger.racing()[0];
    if (!leader) return;
    const next = river.reaches[reachEntered + 1];
    if (next && ledger.racing().length === ducks.length && leader.y >= next.y) {
      reachEntered++;
      pending.push({ type: "commentary", cue: "moment", names: [leader.racer.name], template: next.line });
      pending.push({ type: "sound", cue: "whoosh", intensity: 0.5 });
    }
    pending.push(...narrator.update(ledger.standings(), elapsedMs));
  }

  const engine: DuckEngine = {
    info,
    get elapsedMs() {
      return elapsedMs;
    },
    get finished() {
      return ledger.finished;
    },
    step() {
      if (ledger.finished) return [];
      pending = [];
      frame++;
      pace.update(ledger.remainingOfLast(), elapsedMs);
      const afloat = ducks.filter((duck) => duck.slot === null);
      for (const duck of afloat) {
        if (duck.trap) spin(duck);
        else drift(duck);
      }
      separate(afloat.filter((duck) => !duck.trap), DUCK_RADIUS * 2);
      for (const duck of afloat) {
        if (!duck.trap) {
          keepClear(duck);
          catchInVortex(duck);
        }
        leaveWake(duck);
      }
      elapsedMs += STEP_MS;
      goOverTheFalls(ledger.crossFinish(elapsedMs, pending));
      narrate();
      if (!ledger.finished && elapsedMs >= info.watchdogMs) goOverTheFalls(ledger.resolveByProgress(elapsedMs, pending));
      return pending;
    },
    standings: ledger.standings,
    speakingOrder: ledger.speakingOrder,
    render(ctx, viewport) {
      renderer.draw(ctx, viewport);
    },
    inspect() {
      return {
        river: {
          width: RIVER_WIDTH,
          duckRadius: DUCK_RADIUS,
          startY: river.startY,
          finishY: river.finishY,
          obstacles: river.obstacles,
          vortices: river.vortices,
          reaches: river.reaches.map((reach) => reach.name),
          banksAt: river.banksAt,
          jetAt: river.jetAt,
          flowAt: river.flowAt,
          speedAt: river.speedAt,
        },
        ducks: ducks.map((duck) => ({
          name: duck.racer.name,
          x: duck.x,
          y: duck.y,
          vx: duck.vx,
          vy: duck.vy,
          placed: duck.slot !== null,
          trapped: duck.trap !== null,
          inJet: river.inJet(duck.x, duck.y),
          wake: duck.wake.map(({ x, y }) => ({ x, y })),
        })),
        surge: pace.scale,
      };
    },
  };

  const renderer = createRenderer({ river, ducks, elapsedMs: () => elapsedMs, reach: () => reachEntered });
  return engine;
}

export const duckDerby: GameMode = {
  info: duckDerbyInfo,
  create: (people, seed) => createDuckDerby(people, seed),
};
