/**
 * Shared pieces for the flow-driven Game Modes (ADR-0002: small purpose-built simulations, no
 * physics engine): things carried by a moving medium instead of colliding as rigid bodies.
 */

import type { Rng } from "./rng";

export const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

/** 0 below `from`, 1 above `to`, eased in between. */
export function smoothstep(from: number, to: number, value: number): number {
  const t = clamp((value - from) / (to - from), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Keeps a Game Mode inside its pacing window by scaling how hard the medium carries everyone.
 * The scale is the same for every person, so it changes when a Scrum Race ends, never who wins.
 */
export interface PaceKeeper {
  /** Multiply the medium's speed by this. */
  readonly scale: number;
  /** Call once a frame with how far the back-marker still has to go. */
  update(remainingOfLast: number, elapsedMs: number): void;
}

export function createPaceKeeper(pace: {
  /** When the back-marker should arrive. */
  targetEndMs: number;
  /** The speed a scale of 1 typically gives. */
  cruiseSpeed: number;
  min: number;
  max: number;
}): PaceKeeper {
  let scale = 1;
  return {
    get scale() {
      return scale;
    },
    update(remainingOfLast, elapsedMs) {
      const secondsLeft = (pace.targetEndMs - elapsedMs) / 1000;
      // Past the target there is no time left to make up: carry the stragglers home flat out.
      const wanted = secondsLeft <= 0 ? pace.max : clamp(remainingOfLast / secondsLeft / pace.cruiseSpeed, pace.min, pace.max);
      scale += (wanted - scale) * 0.03;
    },
  };
}

/** A sideways urge that eases toward a target and picks a new target every second or so. */
export interface Wander {
  value: number;
  target: number;
  nextTurnMs: number;
}

export function createWander(): Wander {
  return { value: 0, target: 0, nextTurnMs: 0 };
}

export function wander(state: Wander, elapsedMs: number, rng: Rng, strength: number): number {
  if (elapsedMs >= state.nextTurnMs) {
    state.target = (rng() * 2 - 1) * strength;
    state.nextTurnMs = elapsedMs + 600 + rng() * 1200;
  }
  state.value += (state.target - state.value) * 0.04;
  return state.value;
}

/** How much of an overlap is eased out per frame. */
const SEPARATION_SOFTNESS = 0.35;

/** Eases overlapping floaters apart. A soft shove in position only: nothing rebounds. */
export function separate<F extends { x: number; y: number }>(floaters: readonly F[], minDistance: number) {
  for (let i = 0; i < floaters.length; i++) {
    for (let j = i + 1; j < floaters.length; j++) {
      const a = floaters[i]!;
      const b = floaters[j]!;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const distance = Math.hypot(dx, dy);
      if (distance >= minDistance) continue;
      const push = ((minDistance - distance) / 2) * SEPARATION_SOFTNESS;
      const nx = distance > 0.001 ? dx / distance : 1;
      const ny = distance > 0.001 ? dy / distance : 0;
      a.x -= nx * push;
      a.y -= ny * push;
      b.x += nx * push;
      b.y += ny * push;
    }
  }
}

/** Lets a cue through at most once every `minGapMs`, so mode moments do not pile up. */
export function createCueGate(minGapMs: number): (elapsedMs: number) => boolean {
  let lastAt = -Infinity;
  return (elapsedMs) => {
    if (elapsedMs - lastAt < minGapMs) return false;
    lastAt = elapsedMs;
    return true;
  };
}
