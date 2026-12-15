/**
 * 🏇 픽셀 트랙 스프린트: a side-scrolling sprint, one lane per person (ADR-0002: a purpose-built
 * simulation, no physics engine). Runners pace themselves three different ways, are pushed and
 * pulled by zones in their lane, and flare into a spurt over the last 200 m.
 */

import { STEP_MS, type EngineEvent, type GameEngine, type GameMode, type Racer } from "../../engine/contract";
import { createCueGate, createPaceKeeper, createWander, wander, type Wander } from "../../engine/drift";
import { createLedger, type Entrant } from "../../engine/ledger";
import { createNarrator } from "../../engine/narrator";
import { GAME_MODE_CATALOG } from "../../engine/registry";
import { createRng, shuffled } from "../../engine/rng";
import { createRenderer } from "./render";
import { PACINGS, SPURT_FROM, TRACK_METRES, buildLane, clockAt, metresAt, type Archetype, type Lane, type Pacing, type Zone } from "./track";

const DT = STEP_MS / 1000;
/** A runner in plain form, untroubled, runs its race in this long. */
const PLAIN_RACE_SECONDS = 26.2;
/** The last runner crosses the line at about this time. */
const TARGET_END_MS = 27_400;
/** How much a runner's form differs from plain on the day, and how far it swings during the race. */
const DAY_FORM = 0.015;
const FORM_SWING = 0.035;
const WIND_PACE = 0.7;
const BOOST_PACE = 1.3;
const STUMBLE_PACE = 0.4;
const STUMBLE_MS = 450;
/** The spurt saves a runner this share of its whole race, whatever its archetype. */
const SPURT_RESERVE = { min: 0.012, max: 0.045 };
const CLOSE_FINISH_METRES = 8;
/** Two runners this close on the line go to the photo. */
const PHOTO_METRES = 3;

const WIND_LINES = ["{0:이/가} 맞바람에 막혔습니다!", "맞바람 구간! {0}의 발이 무거워집니다!"];
const BOOST_LINES = ["{0:이/가} 부스트 존을 밟았습니다! 가속!", "{0}, 순풍 부스트를 타고 치고 나갑니다!"];
const STUMBLE_LINE = "{0:이/가} 허들에 걸려 휘청합니다!";
const SPURT_LINE = "라스트 200m! {0:이/가} 불꽃 스퍼트를 터뜨립니다!";
const SPURT_FOLLOW_LINE = "{0}의 불꽃 스퍼트에도 불이 붙었습니다!";
const PHOTO_LINE = "📸 사진 판독! {0:이/가} {1:을/를} 간발의 차로 따돌렸습니다!";

export interface Sprinter extends Entrant {
  lane: number;
  pacing: Pacing;
  course: Lane;
  /** How much of its race it has run: 0 at the start, 1 on the line. */
  clock: number;
  metres: number;
  /** Metres per second over the last frame. */
  speed: number;
  form: number;
  mood: Wander;
  /** How much faster its clock runs in the spurt. */
  spurtKick: number;
  /** What the last frame was run in. */
  zone: Zone | null;
  spurting: boolean;
  stumbling: boolean;
  stumbleUntilMs: number;
}

export interface PhotoFinish {
  first: string;
  second: string;
  /** How far apart they were on the line. */
  marginMetres: number;
  atMs: number;
}

/** A read-only look inside a sprint Scrum Race, for the track's own invariants. */
export interface SprintSnapshot {
  track: { metres: number; spurtFrom: number; lanes: Lane[] };
  runners: {
    name: string;
    lane: number;
    archetype: Archetype;
    metres: number;
    speed: number;
    inWind: boolean;
    inBoost: boolean;
    stumbling: boolean;
    spurting: boolean;
    placed: boolean;
  }[];
  /** The latest photo finish, if there has been one. */
  photoFinish: PhotoFinish | null;
}

export interface SprintEngine extends GameEngine {
  inspect(): SprintSnapshot;
}

export const trackSprintInfo = GAME_MODE_CATALOG["track-sprint"];

export function createTrackSprint(people: readonly Racer[], seed: number, options: { watchdogMs?: number } = {}): SprintEngine {
  const info = { ...trackSprintInfo, watchdogMs: options.watchdogMs ?? trackSprintInfo.watchdogMs };
  const rng = createRng(seed);

  // Lanes are shuffled by the seed and archetypes drawn at random, so no name or lobby position carries an advantage.
  const sprinters: Sprinter[] = shuffled(people, rng).map((racer, lane) => {
    const pacing = PACINGS[Math.floor(rng() * PACINGS.length)]!;
    const reserve = SPURT_RESERVE.min + rng() * (SPURT_RESERVE.max - SPURT_RESERVE.min);
    // The last 200 m is a different share of each archetype's clock, so the kick is sized to save the same time.
    const spurtClock = 1 - clockAt(pacing, SPURT_FROM);
    return {
      racer,
      slot: null,
      lane,
      pacing,
      course: buildLane(rng, pacing),
      clock: 0,
      metres: 0,
      speed: 0,
      form: 1 + (rng() * 2 - 1) * DAY_FORM,
      mood: createWander(),
      spurtKick: reserve / (spurtClock - reserve),
      zone: null,
      spurting: false,
      stumbling: false,
      stumbleUntilMs: 0,
    };
  });

  const ledger = createLedger(sprinters, { span: TRACK_METRES, covered: (sprinter) => sprinter.metres, closeFinishDistance: CLOSE_FINISH_METRES });
  const pace = createPaceKeeper({ targetEndMs: TARGET_END_MS, cruiseSpeed: TRACK_METRES / PLAIN_RACE_SECONDS, min: 0.8, max: 1.5 });
  const narrator = createNarrator();
  const zoneCue = createCueGate(2800);
  const stumbleCue = createCueGate(2600);
  const spurtCue = createCueGate(1800);
  const photoCue = createCueGate(1500);
  let elapsedMs = 0;
  let spurtCalled = false;
  let photoFinish: PhotoFinish | null = null;
  let pending: EngineEvent[] = [];

  function moment(names: string[], lines: readonly string[]) {
    pending.push({ type: "commentary", cue: "moment", names, template: lines[Math.floor(rng() * lines.length)]! });
  }

  /** What the coming frame is run in: a zone, a stumble, the spurt. Returns how fast the runner's clock runs. */
  function takeStock(sprinter: Sprinter): number {
    const zone = sprinter.course.zones.find((z) => sprinter.metres >= z.from && sprinter.metres < z.to) ?? null;
    if (zone && zone !== sprinter.zone) {
      pending.push({ type: "sound", cue: "whoosh", intensity: zone.kind === "boost" ? 0.5 : 0.25 });
      if (zoneCue(elapsedMs)) moment([sprinter.racer.name], zone.kind === "boost" ? BOOST_LINES : WIND_LINES);
    }
    sprinter.zone = zone;
    sprinter.stumbling = elapsedMs < sprinter.stumbleUntilMs;
    const spurting = sprinter.metres >= SPURT_FROM;
    if (spurting && !sprinter.spurting) {
      pending.push({ type: "sound", cue: "whoosh", intensity: 0.6 });
      if (!spurtCalled) moment([sprinter.racer.name], [SPURT_LINE]);
      else if (spurtCue(elapsedMs)) moment([sprinter.racer.name], [SPURT_FOLLOW_LINE]);
      spurtCalled = true;
    }
    sprinter.spurting = spurting;
    return (
      (sprinter.form + wander(sprinter.mood, elapsedMs, rng, FORM_SWING)) *
      (zone ? (zone.kind === "wind" ? WIND_PACE : BOOST_PACE) : 1) *
      (sprinter.stumbling ? STUMBLE_PACE : 1) *
      (spurting ? 1 + sprinter.spurtKick : 1)
    );
  }

  function run(sprinter: Sprinter) {
    const rate = takeStock(sprinter) * pace.scale;
    const from = sprinter.metres;
    sprinter.clock += (rate * DT) / PLAIN_RACE_SECONDS;
    // Past the line, distance is counted by when the line was crossed, so a same-frame finish goes to whoever got there first.
    sprinter.metres = sprinter.clock < 1 ? metresAt(sprinter.pacing, sprinter.clock) : TRACK_METRES * (1 + (sprinter.clock - 1) / rate);
    sprinter.speed = (sprinter.metres - from) / DT;
    for (const hurdle of sprinter.course.hurdles) {
      if (hurdle.at <= from || hurdle.at > sprinter.metres) continue;
      if (!hurdle.trips) {
        pending.push({ type: "sound", cue: "peg", intensity: 0.2, pitch: 0.6 });
        continue;
      }
      sprinter.stumbleUntilMs = elapsedMs + STEP_MS + STUMBLE_MS;
      pending.push({ type: "sound", cue: "impact", intensity: 0.5 });
      if (stumbleCue(elapsedMs)) moment([sprinter.racer.name], [STUMBLE_LINE]);
    }
  }

  /** Sends a finish too close to call to the photo. */
  function judgeTheLine(through: readonly Sprinter[]) {
    through.forEach((sprinter, i) => {
      const rival = through[i + 1] ?? ledger.racing()[0];
      if (!rival || sprinter.metres - rival.metres > PHOTO_METRES || !photoCue(elapsedMs)) return;
      photoFinish = { first: sprinter.racer.name, second: rival.racer.name, marginMetres: sprinter.metres - rival.metres, atMs: elapsedMs };
      moment([photoFinish.first, photoFinish.second], [PHOTO_LINE]);
      pending.push({ type: "sound", cue: "slowmo", intensity: 0.8 });
    });
  }

  const engine: SprintEngine = {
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
      for (const sprinter of sprinters) if (sprinter.slot === null) run(sprinter);
      elapsedMs += STEP_MS;
      judgeTheLine(ledger.crossFinish(elapsedMs, pending));
      pending.push(...narrator.update(ledger.standings(), elapsedMs));
      // The watchdog's ruling is not a finish: nobody it places goes to the photo.
      if (!ledger.finished && elapsedMs >= info.watchdogMs) ledger.resolveByProgress(elapsedMs, pending);
      return pending;
    },
    standings: ledger.standings,
    speakingOrder: ledger.speakingOrder,
    render(ctx, viewport) {
      renderer.draw(ctx, viewport);
    },
    inspect() {
      return {
        track: { metres: TRACK_METRES, spurtFrom: SPURT_FROM, lanes: sprinters.map((sprinter) => sprinter.course) },
        runners: sprinters.map((sprinter) => ({
          name: sprinter.racer.name,
          lane: sprinter.lane,
          archetype: sprinter.pacing.archetype,
          metres: sprinter.metres,
          speed: sprinter.speed,
          inWind: sprinter.zone?.kind === "wind",
          inBoost: sprinter.zone?.kind === "boost",
          stumbling: sprinter.stumbling,
          spurting: sprinter.spurting,
          placed: sprinter.slot !== null,
        })),
        photoFinish,
      };
    },
  };

  const renderer = createRenderer({ sprinters, elapsedMs: () => elapsedMs, photoFinish: () => photoFinish });
  return engine;
}

export const trackSprint: GameMode = {
  info: trackSprintInfo,
  create: (people, seed) => createTrackSprint(people, seed),
};
