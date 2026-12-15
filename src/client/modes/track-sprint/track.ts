/**
 * The 🏇 track-sprint track: 1000 m of straight, one lane per person.
 *
 *   start → wind zones, boost zones and hurdles in each lane → last 200 m → finish line
 *
 * Every runner runs the same race on its own clock, 0 at the start and 1 on the line. A pacing
 * archetype only bends where along the track a runner is at each moment of that clock: a
 * front-runner is ahead of it early, a closer behind. Whatever speeds a clock up or slows it down
 * (form, zones, a trip, the spurt) is measured on the clock, never on the track, so an archetype
 * changes how a race looks and never who wins it. Distances are metres.
 */

import { shuffled, type Rng } from "../../engine/rng";

export const TRACK_METRES = 1000;
export const SPURT_FROM = TRACK_METRES - 200;

export type Archetype = "front-runner" | "steady" | "closer";

export interface Pacing {
  archetype: Archetype;
  /** Shown beside the lane. */
  label: string;
  /** How far ahead of its clock (or behind, if negative) a runner is at halfway, as a share of a quarter of the track. */
  bend: number;
}

export const PACINGS: readonly Pacing[] = [
  { archetype: "front-runner", label: "선행", bend: 0.2 },
  { archetype: "steady", label: "페이스", bend: 0 },
  { archetype: "closer", label: "추입", bend: -0.2 },
];

/** How far down the track a runner is once `clock` of its race is run. */
export function metresAt(pacing: Pacing, clock: number): number {
  return TRACK_METRES * (clock + pacing.bend * clock * (1 - clock));
}

/** How much of its race a runner has run when it reaches `metres`. */
export function clockAt(pacing: Pacing, metres: number): number {
  let low = 0;
  let high = 1;
  for (let i = 0; i < 40; i++) {
    const middle = (low + high) / 2;
    if (metresAt(pacing, middle) < metres) low = middle;
    else high = middle;
  }
  return (low + high) / 2;
}

export interface Zone {
  kind: "wind" | "boost";
  from: number;
  to: number;
}

export interface Hurdle {
  at: number;
  /** Whether the lane's runner trips on it. */
  trips: boolean;
}

export interface Lane {
  zones: Zone[];
  hurdles: Hurdle[];
}

/** Zones and hurdles are dealt into this many stretches of a runner's clock, one each, all before the last 200 m. */
const STRETCHES = 8;
const FIRST_STRETCH = 0.06;
const STRETCH_CLOCK = 0.0825;
const ZONE_CLOCK = 0.04;
/** A zone ends this long before its stretch does, so two zones never touch. */
const ZONE_CLEARANCE = 0.012;
const HURDLES = 2;
const TRIP_CHANCE = 0.45;

/** One lane's zones and hurdles, laid where its runner's pacing puts them. */
export function buildLane(rng: Rng, pacing: Pacing): Lane {
  const stretches = shuffled(Array.from({ length: STRETCHES }, (_, i) => FIRST_STRETCH + i * STRETCH_CLOCK), rng);
  const zone = (kind: Zone["kind"]): Zone => {
    const from = stretches.pop()! + rng() * (STRETCH_CLOCK - ZONE_CLOCK - ZONE_CLEARANCE);
    return { kind, from: metresAt(pacing, from), to: metresAt(pacing, from + ZONE_CLOCK) };
  };
  const winds = Array.from({ length: 1 + Math.floor(rng() * 3) }, () => zone("wind"));
  const boosts = Array.from({ length: 1 + Math.floor(rng() * 3) }, () => zone("boost"));
  const hurdles = Array.from({ length: HURDLES }, () => ({ at: metresAt(pacing, stretches.pop()! + rng() * STRETCH_CLOCK * 0.5), trips: rng() < TRIP_CHANCE }));
  return { zones: [...winds, ...boosts].sort((a, b) => a.from - b.from), hurdles: hurdles.sort((a, b) => a.at - b.at) };
}
