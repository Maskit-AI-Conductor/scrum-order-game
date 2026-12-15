/**
 * The 🦆 duck-derby river: a 2D flow field, not a rigid-body course.
 *
 *   upstream → rapids → vortex gorge → log shallows → waterfall
 *
 * The current is fastest along a jet stream that wanders from bank to bank and slack near the
 * banks. Vortices sit beside the jet; logs and rocks are lodged in the stream for ducks to steer
 * around. Speeds are px per second, y grows downstream.
 */

import { clamp, smoothstep } from "../../engine/drift";
import type { Rng } from "../../engine/rng";

export const RIVER_WIDTH = 520;
export const DUCK_RADIUS = 9;

const START_Y = 70;
const LENGTH = 4400;
const JET_SPEED = 240;
const SLACK_SPEED = 128;
/** How far from the jet's centre line its pull fades. */
const JET_REACH = 54;
/** A duck this close to the jet's centre line is riding it. */
const JET_CORE = 40;
/** Within this of a bank the water drags. */
const SHALLOWS = 46;
/** The current quickens over the last stretch before the lip. */
const LIP_RUN = 280;
const VORTEX_RADIUS = 50;
const VORTEX_CORE = 24;
const VORTEX_SWIRL = 58;
const VORTEX_PULL = 36;

export interface Vec {
  x: number;
  y: number;
}

/** A log is a capsule around the spine a→b; a rock is one whose spine is a point. */
export interface Obstacle {
  kind: "log" | "rock";
  a: Vec;
  b: Vec;
  radius: number;
}

export interface Vortex extends Vec {
  radius: number;
  /** Inside this a duck is caught. */
  core: number;
  spin: 1 | -1;
}

export interface Reach {
  name: string;
  /** Commentary when the leader enters. `{0}` is the leader. */
  line: string;
  y: number;
}

export interface River {
  startY: number;
  finishY: number;
  /** Where the foot of the waterfall is drawn. */
  bottomY: number;
  obstacles: Obstacle[];
  vortices: Vortex[];
  reaches: Reach[];
  banksAt(y: number): { left: number; right: number };
  /** The x of the jet stream's centre line. */
  jetAt(y: number): number;
  inJet(x: number, y: number): boolean;
  /** The water's velocity. */
  flowAt(x: number, y: number): Vec;
  /** The water's speed, for comparing fast water with slack. */
  speedAt(x: number, y: number): number;
  /** Start positions for `count` ducks: one rank across the river. */
  startSlots(count: number): Vec[];
}

/** What lies in the stream, by how far down the river it is (0 start, 1 waterfall). */
const FEATURES: readonly (readonly [number, "log" | "rock" | "vortex"])[] = [
  [0.1, "rock"], [0.16, "log"], [0.23, "vortex"], [0.3, "log"], [0.37, "vortex"], [0.44, "rock"], [0.5, "vortex"],
  [0.57, "log"], [0.63, "vortex"], [0.7, "log"], [0.76, "rock"], [0.81, "vortex"], [0.87, "log"],
];

const REACHES: readonly (readonly [number, string, string])[] = [
  [0, "상류", ""],
  [0.2, "급류", "급류 구간 진입! {0:이/가} 물살을 타고 앞서갑니다!"],
  [0.46, "소용돌이 협곡", "소용돌이 협곡입니다! {0:이/가} 맨 앞에서 헤쳐 나갑니다!"],
  [0.72, "통나무 여울", "통나무 여울! {0:이/가} 요리조리 빠져나갑니다!"],
  [0.92, "폭포", "폭포가 보입니다! {0:이/가} 가장 먼저 떨어질까요?!"],
];

export function buildRiver(rng: Rng): River {
  const finishY = START_Y + LENGTH;
  const bendPhase = rng() * Math.PI * 2;
  const widthPhase = rng() * Math.PI * 2;
  const jetPhase = rng() * Math.PI * 2;

  const centre = (y: number) => RIVER_WIDTH / 2 + 38 * Math.sin(y / 520 + bendPhase);
  const bendSlope = (y: number) => (38 / 520) * Math.cos(y / 520 + bendPhase);
  const halfWidth = (y: number) => 190 + 24 * Math.sin(y / 330 + widthPhase);
  const jetAt = (y: number) => centre(y) + halfWidth(y) * 0.5 * Math.sin(y / 300 + jetPhase);
  const at = (fraction: number) => START_Y + LENGTH * fraction;

  const obstacles: Obstacle[] = [];
  const vortices: Vortex[] = [];
  for (const [fraction, kind] of FEATURES) {
    const y = at(fraction) + (rng() - 0.5) * 60;
    const reach = halfWidth(y);
    if (kind === "vortex") {
      const side = rng() < 0.5 ? -1 : 1;
      const x = clamp(jetAt(y) + side * (58 + rng() * 30), centre(y) - reach + 62, centre(y) + reach - 62);
      vortices.push({ x, y, radius: VORTEX_RADIUS, core: VORTEX_CORE, spin: rng() < 0.5 ? -1 : 1 });
    } else if (kind === "rock") {
      const x = centre(y) + (rng() * 2 - 1) * reach * 0.5;
      obstacles.push({ kind, a: { x, y }, b: { x, y }, radius: 15 + rng() * 7 });
    } else {
      // Lodged at a slant, so the current slides a duck along it instead of pinning it.
      const x = centre(y) + (rng() * 2 - 1) * reach * 0.4;
      const half = 36 + rng() * 16;
      const slant = (0.35 + rng() * 0.45) * (rng() < 0.5 ? -1 : 1);
      const dx = Math.cos(slant) * half;
      const dy = Math.sin(slant) * half;
      obstacles.push({ kind, a: { x: x - dx, y: y - dy }, b: { x: x + dx, y: y + dy }, radius: 10 });
    }
  }

  function flowAt(x: number, y: number): Vec {
    const mid = centre(y);
    const toBank = halfWidth(y) - Math.abs(x - mid);
    const jet = Math.exp(-(((x - jetAt(y)) / JET_REACH) ** 2));
    const drag = clamp(toBank / SHALLOWS, 0.72, 1);
    let down = (SLACK_SPEED + (JET_SPEED - SLACK_SPEED) * jet) * drag * (1 + 0.5 * smoothstep(finishY - LIP_RUN, finishY, y));
    let across = bendSlope(y) * down;
    for (const vortex of vortices) {
      const dx = x - vortex.x;
      const dy = y - vortex.y;
      const distance = Math.hypot(dx, dy);
      if (distance >= vortex.radius || distance < 0.001) continue;
      const strength = 1 - distance / vortex.radius;
      // The water turns about the eye, is drawn toward it, and loses its way downstream.
      down *= 1 - 0.5 * strength;
      across += ((-dy / distance) * vortex.spin * VORTEX_SWIRL - (dx / distance) * VORTEX_PULL) * strength;
      down += ((dx / distance) * vortex.spin * VORTEX_SWIRL - (dy / distance) * VORTEX_PULL) * strength;
    }
    return { x: across, y: down };
  }

  return {
    startY: START_Y,
    finishY,
    bottomY: finishY + 300,
    obstacles,
    vortices,
    reaches: REACHES.map(([fraction, name, line]) => ({ name, line, y: at(fraction) })),
    banksAt: (y) => ({ left: centre(y) - halfWidth(y), right: centre(y) + halfWidth(y) }),
    jetAt,
    inJet: (x, y) => Math.abs(x - jetAt(y)) < JET_CORE,
    flowAt,
    speedAt(x, y) {
      const flow = flowAt(x, y);
      return Math.hypot(flow.x, flow.y);
    },
    startSlots(count) {
      const span = (halfWidth(START_Y) - 40) * 2;
      return Array.from({ length: count }, (_, i) => ({
        x: centre(START_Y) - span / 2 + (span * (i + 0.5)) / count,
        y: START_Y,
      }));
    },
  };
}

/** The point on an obstacle's spine nearest to (x, y). */
export function nearestOnSpine(obstacle: Obstacle, x: number, y: number): Vec {
  const { a, b } = obstacle;
  const lengthSquared = (b.x - a.x) ** 2 + (b.y - a.y) ** 2;
  const along = lengthSquared === 0 ? 0 : clamp(((x - a.x) * (b.x - a.x) + (y - a.y) * (b.y - a.y)) / lengthSquared, 0, 1);
  return { x: a.x + (b.x - a.x) * along, y: a.y + (b.y - a.y) * along };
}
