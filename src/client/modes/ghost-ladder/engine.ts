/**
 * 🪜 동시 질주 사다리: everyone runs the ladder down at once (ADR-0002: a purpose-built
 * simulation, no physics engine). The ladder alone decides who lands in which slot; the run
 * decides only when. Each runner's pace is steered so the slots fill in order, 1st first.
 */

import { STEP_MS, type EngineEvent, type GameEngine, type GameMode, type Racer } from "../../engine/contract";
import { clamp, createCueGate, smoothstep } from "../../engine/drift";
import { createLedger, type Entrant } from "../../engine/ledger";
import { createNarrator } from "../../engine/narrator";
import { GAME_MODE_CATALOG } from "../../engine/registry";
import { createRng, shuffled } from "../../engine/rng";
import { buildLadder, pointAt, touches, type Leg, type Route } from "./ladder";
import { createRenderer } from "./render";

const DT = STEP_MS / 1000;
/** The last runner lands somewhere in this window. */
const LAST_LANDS_MS = { from: 25_600, to: 27_200 };
/** Landings are spread over this long per person after the first, up to a limit, and never closer than the minimum. */
const LANDING_SPREAD_MS = 1100;
const MAX_LANDING_SPREAD_MS = 7500;
const MIN_LANDING_GAP_MS = 220;
/**
 * A runner runs at its own whim for the first part of its run, then is steered toward its
 * landing time: fractions of that time.
 */
const WHIM_UNTIL = 0.2;
const STEERED_FROM = 0.65;
const WHIM_SWING = 0.15;
const PACE = { min: 0.35, max: 3 };
/** A runner sees a rung this far below it, and waits this far above its slot until the slot before it is taken. */
const SIGHT = 64;
const HOLD_SHORT = 1;
const CLOSE_FINISH_DISTANCE = 48;

const BRIDGE_LINES = ["안개가 걷힙니다! {0} 앞에 다리가 나타났습니다!", "{0} 앞의 안개 속에 다리가 숨어 있었습니다!"];
const DECOY_LINE = "{0} 앞의 안개는 꽝! 그대로 직진합니다!";
const CROSS_LINES = ["{0:이/가} 다리를 건너 옆줄로 넘어갑니다!", "{0}, 다리를 타고 줄을 바꿉니다!"];
const ESCALATOR_LINES = ["{0:이/가} 터보 에스컬레이터에 올라탔습니다!", "{0}, 에스컬레이터로 쭉 미끄러져 내려갑니다!"];

export interface Runner extends Entrant {
  startColumn: number;
  route: Route;
  /** The slot the ladder leads to. */
  landsInSlot: number;
  landsAtMs: number;
  /** How far along its route it has run. */
  travelled: number;
  leg: Leg;
  x: number;
  y: number;
  /** Its own pace early on, and where in its swing that pace is. */
  whim: number;
  phase: number;
  /** Rate of descent over the last frame, px per second. */
  descent: number;
}

/** A read-only look inside a ladder Scrum Race, for the ladder's own invariants. */
export interface LadderSnapshot {
  ladder: {
    columns: number[];
    depth: number;
    /** The slot (1-based) at the foot of each column. */
    slots: number[];
    rungs: { left: number; y: number; bridge: boolean; revealed: boolean; crossed: boolean }[];
    escalators: { column: number; from: number; to: number }[];
  };
  runners: {
    name: string;
    startColumn: number;
    x: number;
    y: number;
    descent: number;
    crossing: boolean;
    onEscalator: boolean;
    placed: boolean;
  }[];
}

export interface LadderEngine extends GameEngine {
  inspect(): LadderSnapshot;
}

export const ghostLadderInfo = GAME_MODE_CATALOG["ghost-ladder"];

/** When each slot is landed in: 1st first, the last inside the pacing window, unevenly spaced so some finishes are close. */
function landingTimes(count: number, rng: () => number): number[] {
  const lastAt = LAST_LANDS_MS.from + rng() * (LAST_LANDS_MS.to - LAST_LANDS_MS.from);
  const spread = Math.min(MAX_LANDING_SPREAD_MS, LANDING_SPREAD_MS * (count - 1));
  const weights = Array.from({ length: count - 1 }, () => 0.2 + rng() * 1.6);
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  const times = [lastAt];
  for (const weight of weights) times.unshift(times[0]! - Math.max(MIN_LANDING_GAP_MS, (spread * weight) / total));
  return times;
}

export function createGhostLadder(people: readonly Racer[], seed: number, options: { watchdogMs?: number } = {}): LadderEngine {
  const info = { ...ghostLadderInfo, watchdogMs: options.watchdogMs ?? ghostLadderInfo.watchdogMs };
  const rng = createRng(seed);
  const ladder = buildLadder(rng, people.length);
  const landsAt = landingTimes(people.length, rng);

  // Start columns are shuffled by the seed, so no name or lobby position carries an advantage.
  const runners: Runner[] = shuffled(people, rng).map((racer, startColumn) => {
    const route = ladder.routeFrom(startColumn);
    const landsInSlot = ladder.slots[route.landsIn]!;
    return {
      racer,
      slot: null,
      startColumn,
      route,
      landsInSlot,
      landsAtMs: landsAt[landsInSlot - 1]!,
      travelled: 0,
      leg: route.legs[0]!,
      x: ladder.columns[startColumn]!,
      y: 0,
      whim: 0.88 + rng() * 0.24,
      phase: rng() * Math.PI * 2,
      descent: 0,
    };
  });

  // At pace 1 a typical runner lands midway through the landings.
  const typicalEffort = runners.reduce((sum, runner) => sum + runner.route.effort, 0) / runners.length;
  const cruiseSpeed = typicalEffort / ((landsAt[0]! + landsAt.at(-1)!) / 2000);

  const ledger = createLedger(runners, { span: ladder.depth, covered: (runner) => runner.y, closeFinishDistance: CLOSE_FINISH_DISTANCE });
  const narrator = createNarrator();
  const fogCue = createCueGate(3000);
  const crossCue = createCueGate(3400);
  const escalatorCue = createCueGate(3000);
  let elapsedMs = 0;
  let pending: EngineEvent[] = [];

  function moment(runner: Runner, lines: readonly string[]) {
    pending.push({ type: "commentary", cue: "moment", names: [runner.racer.name], template: lines[Math.floor(rng() * lines.length)]! });
  }

  /** The route still to run, at pace 1. */
  function effortLeft(runner: Runner): number {
    const { route, leg } = runner;
    const afterLeg = route.legs.slice(route.legs.indexOf(leg) + 1).reduce((sum, later) => sum + later.length / later.pace, 0);
    return (leg.startsAt + leg.length - runner.travelled) / leg.pace + afterLeg;
  }

  /** Its own whim early on; later, whatever brings it to its slot on time. */
  function paceOf(runner: Runner): number {
    const whim = runner.whim * (1 + WHIM_SWING * Math.sin(elapsedMs / 700 + runner.phase));
    const secondsLeft = Math.max(DT, (runner.landsAtMs - elapsedMs) / 1000);
    const onTime = effortLeft(runner) / secondsLeft / cruiseSpeed;
    const steered = smoothstep(WHIM_UNTIL, STEERED_FROM, elapsedMs / runner.landsAtMs);
    return clamp(whim + (onTime - whim) * steered, PACE.min, PACE.max);
  }

  function enter(runner: Runner, leg: Leg) {
    runner.leg = leg;
    if (leg.rung) {
      leg.rung.crossedAtMs ??= elapsedMs;
      pending.push({ type: "sound", cue: "whoosh", intensity: 0.3 });
      if (crossCue(elapsedMs)) moment(runner, CROSS_LINES);
    }
    if (leg.escalator) {
      pending.push({ type: "sound", cue: "whoosh", intensity: 0.5 });
      if (escalatorCue(elapsedMs)) moment(runner, ESCALATOR_LINES);
    }
  }

  function run(runner: Runner, mayLand: boolean) {
    const { route } = runner;
    const limit = mayLand ? route.length : route.length - HOLD_SHORT;
    let effort = cruiseSpeed * paceOf(runner) * DT;
    while (runner.travelled < limit) {
      const legEnd = runner.leg.startsAt + runner.leg.length;
      const reach = Math.min(limit, legEnd);
      const room = reach - runner.travelled;
      if (effort * runner.leg.pace < room) {
        runner.travelled += effort * runner.leg.pace;
        break;
      }
      runner.travelled = reach;
      effort -= room / runner.leg.pace;
      const next = route.legs[route.legs.indexOf(runner.leg) + 1];
      if (reach < legEnd || !next) break;
      enter(runner, next);
    }
    const depthBefore = runner.y;
    const landed = runner.travelled >= route.length;
    ({ x: runner.x, y: runner.y } = landed ? { x: ladder.columns[route.landsIn]!, y: ladder.depth } : pointAt(route, runner.travelled));
    runner.descent = (runner.y - depthBefore) / DT;
  }

  /** Fog lifts off the rungs a descending runner comes up to: a bridge, or nothing at all. */
  function lookAhead(runner: Runner) {
    if (runner.leg.rung) return;
    for (const rung of ladder.rungs) {
      if (rung.revealedAtMs !== null) continue;
      if (!touches(rung, runner.leg.column)) continue;
      if (rung.y < runner.y || rung.y - runner.y > SIGHT) continue;
      rung.revealedAtMs = elapsedMs;
      pending.push({ type: "sound", cue: "peg", intensity: rung.bridge ? 0.5 : 0.25, pitch: rung.row / 12 });
      if (fogCue(elapsedMs)) moment(runner, rung.bridge ? BRIDGE_LINES : [DECOY_LINE]);
    }
  }

  /** The watchdog's ruling: everyone still running drops straight into the slot the ladder leads them to. */
  function dropIntoSlots() {
    for (const runner of runners.filter((r) => r.slot === null).sort((a, b) => a.landsInSlot - b.landsInSlot)) {
      runner.travelled = runner.route.length;
      runner.leg = runner.route.legs.at(-1)!;
      runner.x = ladder.columns[runner.route.landsIn]!;
      runner.y = ladder.depth;
      for (const leg of runner.route.legs) if (leg.rung) leg.rung.crossedAtMs ??= elapsedMs;
      ledger.crossFinish(elapsedMs, pending);
    }
    for (const rung of ladder.rungs) rung.revealedAtMs ??= elapsedMs;
  }

  const engine: LadderEngine = {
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
      // Only the runner bound for the next open slot may land, so the slots fill in order.
      const openSlot = runners.filter((runner) => runner.slot !== null).length + 1;
      for (const runner of runners) {
        if (runner.slot !== null) continue;
        run(runner, runner.landsInSlot === openSlot);
        lookAhead(runner);
      }
      elapsedMs += STEP_MS;
      ledger.crossFinish(elapsedMs, pending);
      pending.push(...narrator.update(ledger.standings(), elapsedMs));
      if (!ledger.finished && elapsedMs >= info.watchdogMs) dropIntoSlots();
      return pending;
    },
    standings: ledger.standings,
    speakingOrder: ledger.speakingOrder,
    render(ctx, viewport) {
      renderer.draw(ctx, viewport);
    },
    inspect() {
      return {
        ladder: {
          columns: [...ladder.columns],
          depth: ladder.depth,
          slots: [...ladder.slots],
          rungs: ladder.rungs.map((rung) => ({ left: rung.left, y: rung.y, bridge: rung.bridge, revealed: rung.revealedAtMs !== null, crossed: rung.crossedAtMs !== null })),
          escalators: ladder.escalators.map((escalator) => ({ ...escalator })),
        },
        runners: runners.map((runner) => ({
          name: runner.racer.name,
          startColumn: runner.startColumn,
          x: runner.x,
          y: runner.y,
          descent: runner.descent,
          crossing: runner.slot === null && runner.leg.rung !== null,
          onEscalator: runner.slot === null && runner.leg.escalator !== null,
          placed: runner.slot !== null,
        })),
      };
    },
  };

  const renderer = createRenderer({ ladder, runners, elapsedMs: () => elapsedMs });
  return engine;
}

export const ghostLadder: GameMode = {
  info: ghostLadderInfo,
  create: (people, seed) => createGhostLadder(people, seed),
};
