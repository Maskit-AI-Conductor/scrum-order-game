/**
 * 🎈 풍선 로켓 상승 레이스: balloons lifted through moving air (ADR-0002: a purpose-built
 * simulation, no physics engine). A balloon takes on the lift and wind of the air around it,
 * lazily, and eases around bird flocks; it is held back at times but never dropped.
 */

import { STEP_MS, type EngineEvent, type GameEngine, type GameMode, type Racer } from "../../engine/contract";
import { clamp, createCueGate, createPaceKeeper, createWander, separate, wander, type Wander } from "../../engine/drift";
import { createLedger, type Entrant } from "../../engine/ledger";
import { createNarrator } from "../../engine/narrator";
import { GAME_MODE_CATALOG } from "../../engine/registry";
import { createRng, shuffled } from "../../engine/rng";
import { createRenderer } from "./render";
import { BALLOON_RADIUS, SKY_WIDTH, buildSky, type Backdrop, type Sky } from "./sky";

const DT = STEP_MS / 1000;
/** The last balloon breaks the tape at about this time. */
const TARGET_END_MS = 27_500;
const CRUISE_SPEED = 140;
/** How far a balloon wanders sideways on its own, px per second. */
const DRIFT = 38;
/** How quickly a balloon takes on the air's motion: sideways, then upward. Balloons are lazy. */
const GRIP_ACROSS = 0.07;
const GRIP_UP = 0.09;
/** A balloon keeps this clear of the edges of the play area. */
const EDGE_MARGIN = 34;
const EDGE_STOP = BALLOON_RADIUS + 6;
/** In the storm: how far a balloon rocks (radians), how hard gusts shove, how much lift they steal. */
const CALM_WOBBLE = 0.04;
const STORM_WOBBLE = 0.5;
const STORM_GUST = 95;
const STORM_SAG = 0.3;
const STATIC_MS = 450;
const STATIC_KICK = 150;
/** A flock is seen from this far below and this far to the side, and holds a balloon to this share of its lift. */
const FLOCK_SIGHT_UP = 140;
const FLOCK_SIGHT_ACROSS = 50;
const FLOCK_DODGE = 150;
const FLOCK_HOLD = 0.4;
const THERMAL_RIDE_MS = 600;
const CLOSE_FINISH_DISTANCE = 40;

const THERMAL_LINES = ["{0:이/가} 상승 기류를 탔습니다!", "{0}, 상승 기류를 타고 쭉쭉 올라갑니다!"];
const STATIC_LINE = "찌릿! {0:이/가} 폭풍 정전기에 휘청입니다!";
const FLOCK_LINE = "{0:이/가} 새 떼에 가로막혔습니다!";

export interface Balloon extends Entrant {
  x: number;
  /** Altitude. Named `y` so balloons can be eased apart like any other floaters. */
  y: number;
  vx: number;
  vy: number;
  drift: Wander;
  /** How far it is rocking, in radians, and where in its rock it is. */
  wobble: number;
  phase: number;
  /** A sideways jolt from static, dying away. */
  jolt: number;
  staticUntilMs: number;
  nextStaticMs: number;
  thermalMs: number;
  inThermal: boolean;
  inFlock: boolean;
  placedAtMs: number | null;
}

/** A read-only look inside a balloon Scrum Race, for the sky's own invariants. */
export interface BalloonSnapshot {
  sky: Pick<Sky, "launchAltitude" | "finishAltitude" | "thermals" | "crosswinds" | "flocks" | "liftAt" | "windAt" | "backdropAt"> & {
    width: number;
    balloonRadius: number;
    layers: string[];
  };
  balloons: {
    name: string;
    x: number;
    altitude: number;
    vx: number;
    /** Rate of climb, px per second. */
    climb: number;
    wobble: number;
    placed: boolean;
    inThermal: boolean;
    inStorm: boolean;
    inFlock: boolean;
  }[];
  /** How far up the leaders have got, 0 launchpad to 1 finish tape. It never goes back down. */
  atmosphere: number;
  backdrop: Backdrop;
}

export interface BalloonEngine extends GameEngine {
  inspect(): BalloonSnapshot;
}

export const balloonAscentInfo = GAME_MODE_CATALOG["balloon-ascent"];

export function createBalloonAscent(people: readonly Racer[], seed: number, options: { watchdogMs?: number } = {}): BalloonEngine {
  const info = { ...balloonAscentInfo, watchdogMs: options.watchdogMs ?? balloonAscentInfo.watchdogMs };
  const rng = createRng(seed);
  const sky = buildSky(rng);

  // Start positions are shuffled by the seed, so no name or lobby position carries an advantage.
  const slots = sky.startSlots(people.length);
  const balloons: Balloon[] = shuffled(people, rng).map((racer, i) => ({
    racer,
    slot: null,
    x: slots[i]!.x,
    y: slots[i]!.altitude,
    vx: 0,
    vy: 0,
    drift: createWander(),
    wobble: CALM_WOBBLE,
    phase: rng() * Math.PI * 2,
    jolt: 0,
    staticUntilMs: 0,
    nextStaticMs: 0,
    thermalMs: 0,
    inThermal: false,
    inFlock: false,
    placedAtMs: null,
  }));

  const span = sky.finishAltitude - sky.launchAltitude;
  const ledger = createLedger(balloons, { span, covered: (balloon) => balloon.y - sky.launchAltitude, closeFinishDistance: CLOSE_FINISH_DISTANCE });
  const pace = createPaceKeeper({ targetEndMs: TARGET_END_MS, cruiseSpeed: CRUISE_SPEED, min: 0.75, max: 1.8 });
  const narrator = createNarrator();
  const thermalCue = createCueGate(3200);
  const mishapCue = createCueGate(2600);
  let elapsedMs = 0;
  let layerEntered = 0;
  let atmosphere = 0;
  let lightningUntilMs = 0;
  let pending: EngineEvent[] = [];

  function moment(names: string[], template: string) {
    pending.push({ type: "commentary", cue: "moment", names, template });
  }

  /** The storm rocks a balloon, shoves it about, and now and then jolts it with static. */
  function weatherStorm(balloon: Balloon, storm: number): { gust: number; lift: number } {
    const charged = elapsedMs < balloon.staticUntilMs;
    balloon.wobble += (CALM_WOBBLE + STORM_WOBBLE * storm + (charged ? 0.3 : 0) - balloon.wobble) * 0.05;
    balloon.jolt *= 0.9;
    if (storm > 0.5 && elapsedMs >= balloon.nextStaticMs) {
      // The first time through, static is only brewing.
      if (balloon.nextStaticMs > 0) {
        balloon.staticUntilMs = elapsedMs + STATIC_MS;
        balloon.jolt = (rng() < 0.5 ? -1 : 1) * STATIC_KICK;
        lightningUntilMs = elapsedMs + 140;
        pending.push({ type: "sound", cue: "impact", intensity: 0.55 });
        if (mishapCue(elapsedMs)) moment([balloon.racer.name], STATIC_LINE);
      }
      balloon.nextStaticMs = elapsedMs + 500 + rng() * 2200;
    }
    return {
      gust: storm * STORM_GUST * Math.sin(elapsedMs / 230 + balloon.phase) + balloon.jolt,
      lift: (1 - STORM_SAG * storm * (0.5 + 0.5 * Math.sin(elapsedMs / 310 + balloon.phase))) * (charged ? 0.5 : 1),
    };
  }

  /** Eases a balloon out from under a flock crossing above it, and holds it back if the birds are on it. */
  function meetFlocks(balloon: Balloon): { dodge: number; lift: number } {
    let dodge = 0;
    let caught = false;
    for (const flock of sky.flocks) {
      const above = flock.altitude - balloon.y;
      if (above < -flock.radius || above > FLOCK_SIGHT_UP) continue;
      const aside = balloon.x - flock.xAt(elapsedMs);
      if (Math.hypot(aside, above) < flock.radius + BALLOON_RADIUS * 0.5) caught = true;
      const sight = flock.radius + BALLOON_RADIUS + FLOCK_SIGHT_ACROSS;
      if (Math.abs(aside) >= sight) continue;
      // Slip behind the flock unless already clear ahead of it.
      const side = Math.abs(aside) < 2 ? -flock.direction : Math.sign(aside);
      dodge += side * (1 - Math.abs(aside) / sight) * (1 - Math.max(0, above) / FLOCK_SIGHT_UP) * FLOCK_DODGE;
    }
    if (caught && !balloon.inFlock) {
      pending.push({ type: "sound", cue: "impact", intensity: 0.3 });
      if (mishapCue(elapsedMs)) moment([balloon.racer.name], FLOCK_LINE);
    }
    balloon.inFlock = caught;
    return { dodge: clamp(dodge, -FLOCK_DODGE, FLOCK_DODGE), lift: caught ? FLOCK_HOLD : 1 };
  }

  function rideThermal(balloon: Balloon) {
    const riding = sky.thermalAt(balloon.x, balloon.y, elapsedMs) > 0.5;
    const before = balloon.thermalMs;
    balloon.thermalMs = riding ? before + STEP_MS : 0;
    balloon.inThermal = riding;
    if (before < THERMAL_RIDE_MS && balloon.thermalMs >= THERMAL_RIDE_MS && thermalCue(elapsedMs)) {
      moment([balloon.racer.name], THERMAL_LINES[Math.floor(rng() * THERMAL_LINES.length)]!);
      pending.push({ type: "sound", cue: "whoosh", intensity: 0.4 });
    }
  }

  function rise(balloon: Balloon) {
    rideThermal(balloon);
    const storm = weatherStorm(balloon, sky.stormAt(balloon.y));
    const flocks = meetFlocks(balloon);
    const room = Math.min(balloon.x, SKY_WIDTH - balloon.x);
    const awayFromEdge = room < EDGE_MARGIN ? (balloon.x < SKY_WIDTH / 2 ? 1 : -1) * (EDGE_MARGIN - room) * 6 : 0;
    const across = sky.windAt(balloon.y, elapsedMs) + wander(balloon.drift, elapsedMs, rng, DRIFT) + storm.gust + flocks.dodge + awayFromEdge;
    const up = sky.liftAt(balloon.x, balloon.y, elapsedMs) * storm.lift * flocks.lift * pace.scale;
    balloon.vx += (across - balloon.vx) * GRIP_ACROSS;
    balloon.vy += (up - balloon.vy) * GRIP_UP;
    balloon.x += balloon.vx * DT;
    balloon.y += balloon.vy * DT;
  }

  /** Balloons nudge each other aside, never down: buoyancy only ever lifts. */
  function jostle(aloft: readonly Balloon[]) {
    const altitudes = aloft.map((balloon) => balloon.y);
    separate(aloft, BALLOON_RADIUS * 2);
    aloft.forEach((balloon, i) => {
      balloon.y = Math.max(balloon.y, altitudes[i]!);
      balloon.x = clamp(balloon.x, EDGE_STOP, SKY_WIDTH - EDGE_STOP);
    });
  }

  function breakTheTape(through: readonly Balloon[]) {
    for (const balloon of through) {
      balloon.placedAtMs = elapsedMs;
      pending.push({ type: "sound", cue: "whoosh", intensity: balloon.slot === 1 ? 0.9 : 0.5 });
    }
    if (through.length > 0) atmosphere = 1;
  }

  function narrate() {
    const leader = ledger.racing()[0];
    if (!leader) return;
    atmosphere = Math.max(atmosphere, clamp((leader.y - sky.launchAltitude) / span, 0, 1));
    const next = sky.layers[layerEntered + 1];
    if (next && ledger.racing().length === balloons.length && leader.y >= next.from) {
      layerEntered++;
      moment([leader.racer.name], next.line);
      pending.push({ type: "sound", cue: "whoosh", intensity: 0.5 });
    }
    pending.push(...narrator.update(ledger.standings(), elapsedMs));
  }

  const engine: BalloonEngine = {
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
      pace.update(ledger.remainingOfLast(), elapsedMs);
      const aloft = balloons.filter((balloon) => balloon.slot === null);
      for (const balloon of aloft) rise(balloon);
      jostle(aloft);
      elapsedMs += STEP_MS;
      breakTheTape(ledger.crossFinish(elapsedMs, pending));
      narrate();
      if (!ledger.finished && elapsedMs >= info.watchdogMs) breakTheTape(ledger.resolveByProgress(elapsedMs, pending));
      return pending;
    },
    standings: ledger.standings,
    speakingOrder: ledger.speakingOrder,
    render(ctx, viewport) {
      renderer.draw(ctx, viewport);
    },
    inspect() {
      return {
        sky: {
          width: SKY_WIDTH,
          balloonRadius: BALLOON_RADIUS,
          launchAltitude: sky.launchAltitude,
          finishAltitude: sky.finishAltitude,
          thermals: sky.thermals,
          crosswinds: sky.crosswinds,
          flocks: sky.flocks,
          layers: sky.layers.map((layer) => layer.name),
          liftAt: sky.liftAt,
          windAt: sky.windAt,
          backdropAt: sky.backdropAt,
        },
        balloons: balloons.map((balloon) => ({
          name: balloon.racer.name,
          x: balloon.x,
          altitude: balloon.y,
          vx: balloon.vx,
          climb: balloon.vy,
          wobble: balloon.wobble,
          placed: balloon.slot !== null,
          inThermal: balloon.inThermal,
          inStorm: sky.stormAt(balloon.y) > 0.5,
          inFlock: balloon.inFlock,
        })),
        atmosphere,
        backdrop: sky.backdropAt(atmosphere),
      };
    },
  };

  const renderer = createRenderer({
    sky,
    balloons,
    elapsedMs: () => elapsedMs,
    layer: () => layerEntered,
    atmosphere: () => atmosphere,
    lightning: () => elapsedMs < lightningUntilMs,
  });
  return engine;
}

export const balloonAscent: GameMode = {
  info: balloonAscentInfo,
  create: (people, seed) => createBalloonAscent(people, seed),
};
