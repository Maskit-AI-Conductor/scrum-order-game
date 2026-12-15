/**
 * The 🎈 balloon-ascent sky: moving air to rise through, not a course to bounce down.
 *
 *   launchpad → sky → clouds → sunset storm → stratosphere finish tape
 *
 * Still air lifts every balloon alike. Thermals are swaying columns that lift harder, crosswinds
 * are bands that blow sideways, the storm shakes whatever is in it, and bird flocks cross the
 * way. Speeds are px per second; altitude grows upward from the launchpad.
 */

import { clamp, smoothstep } from "../../engine/drift";
import type { Rng } from "../../engine/rng";

export const SKY_WIDTH = 520;
export const BALLOON_RADIUS = 11;

const CEILING = 4000;
const BASE_LIFT = 122;
const THERMAL_LIFT = 95;
const THERMAL_HALF_WIDTH = 50;
const THERMAL_SWAY = 45;
const WIND_SPEED = 82;
/** Columns and bands fade in and out over this much altitude. */
const FADE = 80;
const FLOCK_RADIUS = 32;
/** A flock flies off one side and back in the other, this far beyond the edges. */
const FLOCK_OVERSHOOT = 80;

export interface Thermal {
  from: number;
  to: number;
  /** The column sways: its centre at `ms`. */
  xAt(ms: number): number;
  halfWidth: number;
}

export interface Crosswind {
  from: number;
  to: number;
  direction: 1 | -1;
  phase: number;
}

export interface Flock {
  altitude: number;
  direction: 1 | -1;
  radius: number;
  xAt(ms: number): number;
}

export interface Cloud {
  x: number;
  altitude: number;
  size: number;
  stormy: boolean;
}

export interface Layer {
  name: string;
  /** Commentary when the leader enters. `{0}` is the leader. */
  line: string;
  from: number;
}

export interface Backdrop {
  layer: string;
  /** Hex colours for the top and bottom of the view. */
  top: string;
  bottom: string;
}

export interface Sky {
  launchAltitude: number;
  finishAltitude: number;
  thermals: Thermal[];
  crosswinds: Crosswind[];
  flocks: Flock[];
  clouds: Cloud[];
  layers: Layer[];
  storm: { from: number; to: number };
  /** How fast the air lifts a balloon. */
  liftAt(x: number, altitude: number, ms: number): number;
  /** 0 outside every thermal, 1 at the heart of one. */
  thermalAt(x: number, altitude: number, ms: number): number;
  /** The sideways wind; 0 outside the crosswind bands. */
  windAt(altitude: number, ms: number): number;
  /** 0 in clear air, 1 deep in the storm. */
  stormAt(altitude: number): number;
  /** The backdrop once the leaders are `fraction` of the way up (0 launchpad, 1 finish tape). */
  backdropAt(fraction: number): Backdrop;
  /** Start positions for `count` balloons: one row on the launchpad. */
  startSlots(count: number): { x: number; altitude: number }[];
}

const LAYERS: readonly (readonly [number, string, string])[] = [
  [0, "하늘", ""],
  [0.28, "구름", "구름층 돌파! {0:이/가} 가장 먼저 뚫고 올라갑니다!"],
  [0.54, "노을 폭풍", "노을빛 폭풍 구간! {0:이/가} 흔들리며 버팁니다!"],
  [0.8, "성층권", "성층권 진입! {0:이/가} 결승 테이프를 향해 솟구칩니다!"],
];

/** Backdrop colours at fractions of the climb: [fraction, top, bottom]. */
const GRADE: readonly (readonly [number, string, string])[] = [
  [0, "#58B0EC", "#BFE6FA"],
  [0.28, "#6FB6E8", "#EAF4FB"],
  [0.54, "#5B3A82", "#F2915C"],
  [0.8, "#0D1238", "#4A2F74"],
  [1, "#04050F", "#141B48"],
];

const CROSSWIND_BANDS: readonly (readonly [number, number])[] = [[0.15, 0.23], [0.37, 0.45], [0.62, 0.7], [0.85, 0.92]];
const FLOCK_HEIGHTS = [0.1, 0.3, 0.48, 0.82, 0.94];
const THERMAL_COUNT = 8;

function mix(from: string, to: string, t: number): string {
  const channel = (hex: string, i: number) => parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16);
  return `#${[0, 1, 2].map((i) => Math.round(channel(from, i) + (channel(to, i) - channel(from, i)) * t).toString(16).padStart(2, "0")).join("")}`.toUpperCase();
}

/** 1 well inside [from, to], fading to 0 at both ends. */
const within = (from: number, to: number, altitude: number) => smoothstep(from, from + FADE, altitude) * (1 - smoothstep(to - FADE, to, altitude));

export function buildSky(rng: Rng): Sky {
  const at = (fraction: number) => CEILING * fraction;

  const thermals: Thermal[] = Array.from({ length: THERMAL_COUNT }, (_, i) => {
    const from = at(0.03 + i * 0.115);
    const centre = 95 + rng() * (SKY_WIDTH - 190);
    const phase = rng() * Math.PI * 2;
    return { from, to: from + at(0.2), halfWidth: THERMAL_HALF_WIDTH, xAt: (ms) => centre + THERMAL_SWAY * Math.sin(ms / 1900 + phase) };
  });

  const firstWind = rng() < 0.5 ? -1 : 1;
  const crosswinds: Crosswind[] = CROSSWIND_BANDS.map(([from, to], i) => ({
    from: at(from),
    to: at(to),
    direction: (i % 2 === 0 ? firstWind : -firstWind) as 1 | -1,
    phase: rng() * Math.PI * 2,
  }));

  const lap = SKY_WIDTH + FLOCK_OVERSHOOT * 2;
  const flocks: Flock[] = FLOCK_HEIGHTS.map((fraction) => {
    const direction = rng() < 0.5 ? -1 : 1;
    const speed = 65 + rng() * 35;
    const offset = rng() * lap;
    return {
      altitude: at(fraction),
      direction,
      radius: FLOCK_RADIUS,
      xAt: (ms) => ((((offset + (direction * speed * ms) / 1000) % lap) + lap) % lap) - FLOCK_OVERSHOOT,
    };
  });

  const storm = { from: at(0.54), to: at(0.77) };
  const clouds: Cloud[] = Array.from({ length: 26 }, (_, i) => {
    const stormy = i >= 14;
    const [from, to] = stormy ? [storm.from, storm.to] : [at(0.24), at(0.52)];
    return { x: rng() * SKY_WIDTH, altitude: from + rng() * (to - from), size: 26 + rng() * 34, stormy };
  });

  function thermalAt(x: number, altitude: number, ms: number): number {
    let strongest = 0;
    for (const thermal of thermals) {
      if (altitude <= thermal.from || altitude >= thermal.to) continue;
      const strength = Math.exp(-(((x - thermal.xAt(ms)) / thermal.halfWidth) ** 2)) * within(thermal.from, thermal.to, altitude);
      strongest = Math.max(strongest, strength);
    }
    return strongest;
  }

  return {
    launchAltitude: 0,
    finishAltitude: CEILING,
    thermals,
    crosswinds,
    flocks,
    clouds,
    layers: LAYERS.map(([fraction, name, line]) => ({ name, line, from: at(fraction) })),
    storm,
    thermalAt,
    liftAt: (x, altitude, ms) => BASE_LIFT + THERMAL_LIFT * thermalAt(x, altitude, ms),
    windAt(altitude, ms) {
      let wind = 0;
      for (const band of crosswinds) {
        if (altitude <= band.from || altitude >= band.to) continue;
        // Gusty, but a band never turns round.
        wind += band.direction * WIND_SPEED * (0.65 + 0.35 * Math.sin(ms / 800 + band.phase)) * within(band.from, band.to, altitude);
      }
      return wind;
    },
    stormAt: (altitude) => within(storm.from, storm.to, altitude),
    backdropAt(fraction) {
      const t = clamp(fraction, 0, 1);
      const next = Math.max(1, GRADE.findIndex(([from]) => from >= t));
      const [fromAt, fromTop, fromBottom] = GRADE[next - 1]!;
      const [toAt, toTop, toBottom] = GRADE[next]!;
      const blend = (t - fromAt) / (toAt - fromAt);
      const layer = LAYERS.filter(([from]) => from <= t).at(-1)![1];
      return { layer, top: mix(fromTop, toTop, blend), bottom: mix(fromBottom, toBottom, blend) };
    },
    startSlots(count) {
      const span = SKY_WIDTH - 110;
      return Array.from({ length: count }, (_, i) => ({ x: 55 + (span * (i + 0.5)) / count, altitude: 0 }));
    },
  };
}
