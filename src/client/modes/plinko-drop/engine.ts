/**
 * 🎯 파칭코 핀 드롭: a short, musical drop through a 14-row pegboard under real gravity (ADR-0002).
 * Matter.js at gravity 0.95 and restitution 0.22, two substeps per frame, side bells and a
 * windmill turned with a matching angular velocity.
 *
 * One ball crosses the board in a few seconds, so people are dropped a few at a time: an opening
 * volley, single drops through the middle, and always a closing duel of two. Who drops when is
 * drawn from the seed and never shown ahead; within a volley, who reaches a finish gate first is
 * up to the pegs. Wherever the schedule would leave the board empty, unnamed brass warm-up balls
 * are dropped, so it chimes from GO! to the last gate.
 */

import Matter from "matter-js";
import { STEP_MS, type EngineEvent, type GameEngine, type GameMode, type Racer } from "../../engine/contract";
import { clamp, createCueGate } from "../../engine/drift";
import { createLedger, type Entrant } from "../../engine/ledger";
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
import { createRng, shuffled, type Rng } from "../../engine/rng";
import { BALL_RADIUS, BOARD_WIDTH, PEG_ROWS, PHYSICS, buildBoard, type Board } from "./board";
import { createRenderer } from "./render";

const { Engine, Body, Composite, Events } = Matter;

/** The first drop, a beat after GO!. */
const FIRST_DROP_MS = 500;
/** The last drop: a ball dropped now reaches a finish gate inside the pacing window. */
const LAST_DROP_MS = 22_300;
/** People in one volley leave their hatches this far apart, so each drop is heard. */
const VOLLEY_GAP_MS = 160;
const MIDDLE_JITTER_MS = 350;
/** A gap between drops longer than this is filled with warm-up balls, about this far apart. */
const WARM_UP_EVERY_MS = 3000;
/** A hatch is not reused until the ball dropped from it has fallen clear. */
const HATCH_CLEAR_MS = 700;
const CLOSE_FINISH_DISTANCE = 44;
/** Peg chimes are never dropped; this caps only the thuds and bells on top of them. */
const MAX_OTHER_SOUNDS_PER_FRAME = 3;
/** How long a peg stays lit after a hit. */
export const PEG_GLOW_MS = 260;

export interface Ball extends Entrant, Stallable {
  /** When it left its hatch; null while it waits in the tray. */
  droppedAtMs: number | null;
}

/** A read-only look inside a plinko Scrum Race, for drawing and for the physics invariants. */
export interface PlinkoSnapshot {
  physics: { gravityY: number; substepsPerFrame: number; ballRestitution: number; pegRestitution: number };
  board: { width: number; dropY: number; funnelY: number; finishY: number; gates: number; pegRows: { y: number; xs: number[] }[] };
  balls: { name: string; x: number; y: number; vy: number; speed: number; state: "waiting" | "falling" | "placed"; restitution: number }[];
  /** How many unnamed warm-up balls are on the board right now. */
  warmUpBalls: number;
  spinners: SpinnerSnapshot[];
}

export interface PlinkoEngine extends GameEngine {
  inspect(): PlinkoSnapshot;
}

export const plinkoDropInfo = GAME_MODE_CATALOG["plinko-drop"];

/** The last two people always drop together, so the pegs settle the last two speaking slots. */
const CLOSING_DUEL = 2;

/**
 * When each of `count` people drops, earliest first: an opening volley, evenly spread single
 * drops, and the closing duel. The spread is the same whatever the head count, so the Scrum Race
 * always ends in its window.
 */
function dropTimes(count: number, rng: Rng): number[] {
  const closing = CLOSING_DUEL;
  const opening = Math.min(count - closing, count >= 7 ? 3 : count >= 5 ? 2 : 1);
  const middle = count - opening - closing;
  const times: number[] = [];
  for (let i = 0; i < opening; i++) times.push(FIRST_DROP_MS + i * VOLLEY_GAP_MS);
  for (let i = 0; i < middle; i++) {
    const even = FIRST_DROP_MS + ((LAST_DROP_MS - FIRST_DROP_MS) * (i + 1)) / (middle + 1);
    times.push(even + (rng() * 2 - 1) * MIDDLE_JITTER_MS);
  }
  for (let i = 0; i < closing; i++) times.push(LAST_DROP_MS + i * VOLLEY_GAP_MS);
  return times.sort((a, b) => a - b);
}

/** When warm-up balls drop: evenly through every stretch the people's own drops would leave empty. */
function warmUpTimes(peopleDropAt: readonly number[]): number[] {
  const times: number[] = [];
  let previous = FIRST_DROP_MS - WARM_UP_EVERY_MS;
  for (const next of peopleDropAt) {
    const extra = Math.ceil((next - previous) / WARM_UP_EVERY_MS) - 1;
    for (let i = 1; i <= extra; i++) times.push(previous + ((next - previous) * i) / (extra + 1));
    previous = next;
  }
  return times;
}

export function createPlinkoDrop(people: readonly Racer[], seed: number, options: { watchdogMs?: number } = {}): PlinkoEngine {
  const info = { ...plinkoDropInfo, watchdogMs: options.watchdogMs ?? plinkoDropInfo.watchdogMs };
  const rng = createRng(seed);
  const board: Board = buildBoard(rng(), rng() < 0.5 ? 1 : -1);
  const physics = createRealGravityWorld();
  Composite.add(physics.world, board.bodies);

  // Shuffled by the seed, so no name or lobby position carries an advantage. This is the order
  // people wait in; the drop order is a second, separate shuffle that is never shown ahead.
  const balls: Ball[] = shuffled(people, rng).map((racer) => ({
    racer,
    slot: null,
    body: marbleBody(0, 0, BALL_RADIUS, PHYSICS.ballRestitution),
    droppedAtMs: null,
    stalledMs: 0,
    nudges: 0,
  }));
  /** Everything that chimes: each person's ball, and the warm-up balls (which belong to nobody). */
  const owners = new Map<number, Ball | null>(balls.map((ball) => [ball.body.id, ball]));
  const times = dropTimes(balls.length, rng);
  const peopleDrops = shuffled(balls, rng).map((ball, i) => ({ ball: ball as Ball | null, atMs: times[i]! }));
  const closingDuel = peopleDrops.slice(-CLOSING_DUEL).map((drop) => drop.ball!);
  const queue = [...peopleDrops, ...warmUpTimes(times).map((atMs) => ({ ball: null, atMs }))].sort((a, b) => a.atMs - b.atMs);
  const warmUps: Stallable[] = [];

  const span = board.finishY - board.dropY;
  const ledger = createLedger(balls, {
    span,
    covered: (ball) => (ball.droppedAtMs === null ? 0 : clamp(ball.body.position.y - board.dropY, 0, span)),
    closeFinishDistance: CLOSE_FINISH_DISTANCE,
  });
  const narrator = createNarrator();
  const dropLineGate = createCueGate(2600);
  const bellLineGate = createCueGate(5000);
  const hatchUsedAt = board.hatches.map(() => -Infinity);
  const pegHitAt = new Map<number, number>();
  let elapsedMs = 0;
  let warmUpCalled = false;
  let funnelReached = false;
  let lastTurns = board.spinners.map(() => 0);
  let pending: EngineEvent[] = [];
  let otherSoundsThisFrame = 0;

  Events.on(physics, "collisionStart", (event) => {
    for (const pair of event.pairs) {
      const body = owners.has(pair.bodyA.id) ? pair.bodyA : owners.has(pair.bodyB.id) ? pair.bodyB : null;
      if (!body) continue;
      const other = body === pair.bodyA ? pair.bodyB : pair.bodyA;
      const row = board.rowOfPeg.get(other.id);
      if (row !== undefined) {
        // A xylophone laid down the board: each row has its own note, falling as the ball does.
        pegHitAt.set(other.id, elapsedMs);
        pending.push({ type: "sound", cue: "peg", intensity: Math.min(1, 0.25 + body.speed / 8), pitch: 1 - row / (PEG_ROWS - 1) });
      } else if (otherSoundsThisFrame >= MAX_OTHER_SOUNDS_PER_FRAME) {
        continue;
      } else if (other.label === "bell") {
        otherSoundsThisFrame++;
        // The two bells are tuned apart: `pitch` below 0.5 is the lower one (see shell/sfx).
        pending.push({ type: "sound", cue: "bell", intensity: Math.min(1, 0.4 + body.speed / 8), pitch: other.position.x < BOARD_WIDTH / 2 ? 0 : 1 });
        const ball = owners.get(body.id);
        if (ball && bellLineGate(elapsedMs)) {
          pending.push({ type: "commentary", cue: "moment", names: [ball.racer.name], template: "딩~! {0:이/가} 사이드 벨을 울립니다!" });
        }
      } else if (body.speed > 2.2) {
        otherSoundsThisFrame++;
        pending.push({ type: "sound", cue: "impact", intensity: Math.min(1, body.speed / 9) });
      }
    }
  });

  /** A hatch nothing was dropped from just now (failing that, the one used longest ago), so balls do not start inside each other. */
  function freeHatch(): number {
    const indexes = board.hatches.map((_, i) => i);
    const free = indexes.filter((i) => elapsedMs - hatchUsedAt[i]! >= HATCH_CLEAR_MS);
    const index = free.length > 0 ? free[Math.floor(rng() * free.length)]! : indexes.sort((a, b) => hatchUsedAt[a]! - hatchUsedAt[b]!)[0]!;
    hatchUsedAt[index] = elapsedMs;
    return board.hatches[index]!;
  }

  function release(body: Matter.Body) {
    // Off the hatch's centre line, so the ball glances off the peg below instead of landing square on it.
    Body.setPosition(body, { x: freeHatch() + (rng() < 0.5 ? -1 : 1) * (2 + rng() * 5), y: board.dropY });
    Body.setVelocity(body, { x: 0, y: 0 });
    Composite.add(physics.world, body);
    pending.push({ type: "sound", cue: "whoosh", intensity: 0.4 });
  }

  function dropWarmUp() {
    const body = marbleBody(0, 0, BALL_RADIUS, PHYSICS.ballRestitution);
    owners.set(body.id, null);
    warmUps.push({ body, stalledMs: 0, nudges: 0 });
    release(body);
    if (warmUpCalled) return;
    warmUpCalled = true;
    pending.push({ type: "commentary", cue: "moment", names: [], template: "몸풀기 황동 구슬이 핀을 울립니다. 누가 언제 떨어질지는 아무도 모릅니다!" });
  }

  /** A warm-up ball has done its job once it reaches the gates. */
  function clearWarmUps() {
    for (let i = warmUps.length - 1; i >= 0; i--) {
      if (warmUps[i]!.body.position.y < board.finishY) continue;
      Composite.remove(physics.world, warmUps[i]!.body);
      warmUps.splice(i, 1);
    }
  }

  function dropDue() {
    while (queue.length > 0 && queue[0]!.atMs <= elapsedMs) {
      const { ball } = queue.shift()!;
      if (!ball) {
        dropWarmUp();
        continue;
      }
      release(ball.body);
      ball.droppedAtMs = elapsedMs;
      if (ball === closingDuel[1]) {
        const names = closingDuel.map((b) => b.racer.name);
        pending.push({ type: "commentary", cue: "moment", names, template: "마지막 동시 드롭! {0:와/과} {1}의 최종 결전입니다!" });
      } else if (ball !== closingDuel[0] && dropLineGate(elapsedMs)) {
        pending.push({ type: "commentary", cue: "moment", names: [ball.racer.name], template: "{0}, 핀 보드로 떨어집니다!" });
      }
    }
  }

  const falling = () => balls.filter((ball) => ball.droppedAtMs !== null && ball.slot === null);

  function narrate() {
    if (!funnelReached) {
      const first = falling().find((ball) => ball.body.position.y >= board.funnelY);
      if (first) {
        funnelReached = true;
        pending.push({ type: "commentary", cue: "moment", names: [first.racer.name], template: "{0:이/가} 가장 먼저 깔때기를 빠져나갑니다!" });
      }
    }
    // Only balls on the board can lead or be overtaken: passing someone still in the tray is no news.
    const waiting = new Set(balls.filter((ball) => ball.droppedAtMs === null).map((ball) => ball.racer.name));
    pending.push(...narrator.update(ledger.standings().filter((standing) => !waiting.has(standing.name)), elapsedMs));
  }

  const engine: PlinkoEngine = {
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
      otherSoundsThisFrame = 0;
      dropDue();
      for (let i = 1; i <= PHYSICS.substepsPerFrame; i++) {
        lastTurns = turnSpinners(board.spinners, elapsedMs + i * PHYSICS.substepMs);
        Engine.update(physics, PHYSICS.substepMs);
        for (const ball of ledger.crossFinish(elapsedMs, pending)) Composite.remove(physics.world, ball.body);
        clearWarmUps();
      }
      elapsedMs += STEP_MS;
      for (const ball of [...falling(), ...warmUps]) nudgeIfStalled(ball, BOARD_WIDTH);
      narrate();
      if (!ledger.finished && elapsedMs >= info.watchdogMs) ledger.resolveByProgress(elapsedMs, pending);
      return pending;
    },
    standings: () => ledger.standings(),
    speakingOrder: () => ledger.speakingOrder(),
    render(ctx, viewport) {
      renderer.draw(ctx, viewport);
    },
    inspect() {
      return {
        physics: {
          gravityY: physics.gravity.y,
          substepsPerFrame: PHYSICS.substepsPerFrame,
          ballRestitution: PHYSICS.ballRestitution,
          pegRestitution: PHYSICS.pegRestitution,
        },
        board: {
          width: BOARD_WIDTH,
          dropY: board.dropY,
          funnelY: board.funnelY,
          finishY: board.finishY,
          gates: board.gates,
          pegRows: board.pegRows,
        },
        balls: balls.map((ball) => ({
          name: ball.racer.name,
          x: ball.body.position.x,
          y: ball.body.position.y,
          vy: ball.body.velocity.y,
          speed: ball.body.speed,
          state: ball.slot !== null ? "placed" : ball.droppedAtMs === null ? "waiting" : "falling",
          restitution: ball.body.restitution,
        })),
        warmUpBalls: warmUps.length,
        spinners: spinnerSnapshots(board.spinners, lastTurns),
      };
    },
  };

  const renderer = createRenderer({ board, balls, warmUps, pegHitAt, elapsedMs: () => elapsedMs });
  return engine;
}

export const plinkoDrop: GameMode = {
  info: plinkoDropInfo,
  create: (people, seed) => createPlinkoDrop(people, seed),
};
