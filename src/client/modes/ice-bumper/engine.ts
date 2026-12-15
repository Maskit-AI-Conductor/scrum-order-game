/**
 * 🧊 도넛 빙판 서바이벌: curling stones on a shrinking ring of ice. A small purpose-built
 * simulation, no physics engine (ADR-0002).
 *
 * The only Game Mode with first-out Rule Polarity: the first stone into the water takes
 * speaking slot 1, and the last survivor speaks last. That is applied here, so the shell
 * receives a Speaking Order already in speaking sequence.
 *
 * Stones slide, dash at each other and bump. Pacing does not rely on luck: every stone plays
 * safe until an elimination is due, then all of them turn reckless together, and if nobody has
 * gone in a little after that the ice under whoever is nearest the water gives way. The same
 * rules apply to every stone, so pacing changes when someone falls, never who.
 */

import { STEP_MS, type EngineEvent, type GameEngine, type GameMode, type Racer, type Standing } from "../../engine/contract";
import { clamp, createCueGate, createWander, smoothstep, wander, type Wander } from "../../engine/drift";
import { createNarrator } from "../../engine/narrator";
import { GAME_MODE_CATALOG } from "../../engine/registry";
import { createRng, shuffled } from "../../engine/rng";
import { createRenderer } from "./render";
import { HOLE_RADIUS, OUTER_RADIUS, RING_COUNT, RING_WIDTH, createRink, type Rink } from "./rink";

export const STONE_RADIUS = 12;
/** Ice is slippery: a stone keeps this much of its speed each frame. */
const GLIDE = 0.978;
/** Stones are granite: a bump passes nearly all of its speed on. */
const BUMP_RESTITUTION = 0.9;

/** When the first stone should fall, and the second to last (which ends the Scrum Race). */
const FIRST_OUT_MS = 5000;
const LAST_OUT_MS = 26_500;
/** Stones turn reckless from this long before an elimination is due... */
const RECKLESS_FROM_MS = 2200;
/** ...and are fully reckless this long after it. */
const RECKLESS_FULL_MS = 800;
/** Overdue by this much, the rim starts cracking in toward whoever is nearest the water. */
const HURRY_AFTER_MS = 1500;
const HURRY_WARNING_MS = 700;
const HURRY_EVERY_MS = 900;
/** Overdue by this much, the ice from the rim in to that stone gives way at once. */
const COLLAPSE_AFTER_MS = 3200;

/** A stone heads for safe ice at up to this speed (px per frame), easing off as it arrives. */
const CRUISE_SPEED = 2.4;
const ARRIVE_EASE = 0.08;
/** How much a stone can change its velocity per frame: its grip on the ice. A reckless stone has little. */
const GRIP = { careful: 0.075, reckless: 0.03 } as const;
/** Getting off a cracking tile is more urgent than drifting to a better one. */
const FLEE_GRIP = { careful: 0.2, reckless: 0.07 } as const;
/** A careful stone this close to the water digs in: its grip is multiplied by up to 1 + this. */
const EDGE_GUARD = 30;
const EDGE_GRIP_BOOST = 3;
/** How far round the ring (radians) a stone may roam in search of better ice. */
const ROAM = 0.4;
/** How far past its own edge a stone checks for water before heading somewhere. */
const LOOK_AHEAD = 10;
/** Below this recklessness a stone still has the nerve to stop dead at the brink. */
const BRINK_NERVE = 0.5;
const BRINK_PROBE = 4;
const DASH_SPEED = { careful: 2.2, reckless: 4.2 } as const;
const DASH_EVERY_MS = { careful: 2400, reckless: 1100 } as const;
const DASH_REACH = 150;
const DASH_AIM_NOISE = 0.22;
/** How long a dash is drawn as a streak. */
export const DASH_STREAK_MS = 320;

/** A margin this wide or wider counts as completely safe on the HUD. */
const SAFE_MARGIN = RING_WIDTH * 2;
/** Someone this close to the water when another stone falls in only just survived. */
const NARROW_ESCAPE_MARGIN = 9;
const MAX_SOUNDS_PER_FRAME = 3;

const LEAD_LINES = {
  "lead-change": "{0:이/가} 빙판 끝으로 밀려납니다! 탈락 위기 1순위!",
  overtake: "이번엔 {0:이/가} 탈락 위기! {1:은/는} 한숨 돌립니다.",
} as const;

export interface Stone {
  racer: Racer;
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** Speaking slot once placed, otherwise null. */
  slot: number | null;
  /** False once it has fallen into the water. */
  alive: boolean;
  fellAtMs: number | null;
  /** 0 (safe) to 1 (about to go in), smoothed so the HUD does not flicker. */
  risk: number;
  nextDashMs: number;
  dashedAtMs: number;
  drift: Wander;
}

/** A read-only look inside an ice-bumper Scrum Race, for the mode's invariants. */
export interface IceSnapshot {
  elapsedMs: number;
  rink: {
    outerRadius: number;
    holeRadius: number;
    totalTiles: number;
    solidTiles: number;
    crackingTiles: number;
    /** The outer edge of the outermost tile still there. */
    iceEdgeRadius: number;
    lastTileFallsAtMs: number;
  };
  stones: { name: string; x: number; y: number; alive: boolean; overIce: boolean }[];
}

export interface IceEngine extends GameEngine {
  inspect(): IceSnapshot;
}

export const iceBumperInfo = GAME_MODE_CATALOG["ice-bumper"];

const mix = (range: { careful: number; reckless: number }, recklessness: number) =>
  range.careful + (range.reckless - range.careful) * recklessness;

/** When each elimination is due: spread evenly, so the last one lands in the pacing window. */
function eliminationTimes(headCount: number): number[] {
  const eliminations = headCount - 1;
  if (eliminations === 1) return [LAST_OUT_MS];
  return Array.from({ length: eliminations }, (_, i) => FIRST_OUT_MS + ((LAST_OUT_MS - FIRST_OUT_MS) * i) / (eliminations - 1));
}

export function createIceBumper(people: readonly Racer[], seed: number, options: { watchdogMs?: number } = {}): IceEngine {
  const info = { ...iceBumperInfo, watchdogMs: options.watchdogMs ?? iceBumperInfo.watchdogMs };
  const rng = createRng(seed);
  const rink: Rink = createRink(rng);
  const dueAt = eliminationTimes(people.length);

  // Places around the ring are shuffled by the seed, so no name or lobby position carries an advantage.
  const startRadius = (HOLE_RADIUS + OUTER_RADIUS) / 2;
  const turn = rng() * Math.PI * 2;
  const stones: Stone[] = shuffled(people, rng).map((racer, i) => {
    const angle = turn + (i / people.length) * Math.PI * 2;
    return {
      racer,
      x: Math.cos(angle) * startRadius,
      y: Math.sin(angle) * startRadius,
      vx: 0,
      vy: 0,
      slot: null,
      alive: true,
      fellAtMs: null,
      risk: 0,
      nextDashMs: 600 + rng() * 1800,
      dashedAtMs: -Infinity,
      drift: createWander(),
    };
  });

  const narrator = createNarrator();
  const splashLineGate = createCueGate(1600);
  let elapsedMs = 0;
  let placedCount = 0;
  let lastHurryAt = -Infinity;
  let ringsCracking = 0;
  let duelCalled = false;
  let pending: EngineEvent[] = [];
  let soundsThisFrame = 0;

  const alive = () => stones.filter((stone) => stone.alive && stone.slot === null);
  const margin = (stone: Stone) => rink.marginAt(stone.x, stone.y, elapsedMs);

  /** When the next elimination is due. */
  const nextDueAt = () => dueAt[Math.min(placedCount, dueAt.length - 1)]!;

  /** 0 while the next elimination is a way off, rising to 1 as it comes due. */
  const recklessness = () => smoothstep(nextDueAt() - RECKLESS_FROM_MS, nextDueAt() + RECKLESS_FULL_MS, elapsedMs);

  function sound(cue: Extract<EngineEvent, { type: "sound" }>["cue"], intensity: number, pitch?: number) {
    if (soundsThisFrame >= MAX_SOUNDS_PER_FRAME) return;
    soundsThisFrame++;
    pending.push({ type: "sound", cue, intensity: clamp(intensity, 0, 1), pitch });
  }

  /** Everyone, next to speak first: those already in the water, then whoever is nearest it. */
  function standings(): Standing[] {
    const placed = stones.filter((s) => s.slot !== null).sort((a, b) => a.slot! - b.slot!);
    const sliding = alive().sort((a, b) => b.risk - a.risk);
    return [...placed, ...sliding].map((s) => ({ name: s.racer.name, progress: s.slot !== null ? 1 : clamp(s.risk, 0, 0.999), slot: s.slot }));
  }

  function place(stone: Stone) {
    stone.slot = ++placedCount;
    pending.push({ type: "placement", name: stone.racer.name, slot: stone.slot, atMs: elapsedMs });
  }

  /**
   * Steers for the best ice nearby, arriving rather than overshooting. Grip decides how well:
   * a careful stone holds its place and digs in near the water; a reckless one slides.
   */
  function steer(stone: Stone, reckless: number) {
    const under = rink.tileAt(stone.x, stone.y);
    const fleeing = under !== null && rink.stateOf(under, elapsedMs) === "cracking";
    // Unless it is running for its life, a stone roams a little way round the ring.
    const roam = fleeing ? 0 : wander(stone.drift, elapsedMs, rng, ROAM);
    const fromX = stone.x * Math.cos(roam) - stone.y * Math.sin(roam);
    const fromY = stone.x * Math.sin(roam) + stone.y * Math.cos(roam);
    const refuge = rink.refugeNear(fromX, fromY, elapsedMs, alive().filter((other) => other !== stone));
    if (!refuge) return;
    const dx = refuge.x - stone.x;
    const dy = refuge.y - stone.y;
    const distance = Math.hypot(dx, dy) || 1;
    // Nobody steers into the water: if the way there is open water, hold still instead.
    const ahead = STONE_RADIUS + LOOK_AHEAD;
    const wayIsIce = distance < ahead || rink.hasIceAt(stone.x + (dx / distance) * ahead, stone.y + (dy / distance) * ahead, elapsedMs);
    const speed = wayIsIce ? Math.min(CRUISE_SPEED, distance * ARRIVE_EASE) : 0;
    const wantX = (dx / distance) * speed - stone.vx;
    const wantY = (dy / distance) * speed - stone.vy;
    const exposure = (1 - reckless) * (1 - clamp(margin(stone) / EDGE_GUARD, 0, 1));
    const grip = mix(fleeing ? FLEE_GRIP : GRIP, reckless) * (1 + EDGE_GRIP_BOOST * exposure);
    const change = Math.min(1, grip / (Math.hypot(wantX, wantY) || 1));
    stone.vx += wantX * change;
    stone.vy += wantY * change;
  }

  /** A dash at whoever nearby is closest to the water: a nudge when careful, a charge when reckless. */
  function dash(stone: Stone, reckless: number) {
    if (elapsedMs < stone.nextDashMs) return;
    stone.nextDashMs = elapsedMs + mix(DASH_EVERY_MS, reckless) * (0.7 + rng() * 0.6);
    const others = alive().filter((other) => other !== stone);
    if (others.length === 0) return;
    const distanceTo = (other: Stone) => Math.hypot(other.x - stone.x, other.y - stone.y);
    const inReach = others.filter((other) => distanceTo(other) < DASH_REACH);
    const target = inReach.length > 0 ? inReach.sort((a, b) => b.risk - a.risk)[0]! : others.sort((a, b) => distanceTo(a) - distanceTo(b))[0]!;
    const aim = Math.atan2(target.y - stone.y, target.x - stone.x) + (rng() * 2 - 1) * DASH_AIM_NOISE;
    const speed = mix(DASH_SPEED, reckless) * (0.85 + rng() * 0.3);
    stone.vx += Math.cos(aim) * speed;
    stone.vy += Math.sin(aim) * speed;
    stone.dashedAtMs = elapsedMs;
    sound("whoosh", 0.2 + reckless * 0.5);
  }

  /** Stones that touch exchange speed. With `holdsTheBrink`, nobody is shoved off the ice just by being pushed apart. */
  function bump(holdsTheBrink: boolean) {
    const sliding = alive();
    const before = sliding.map((stone) => ({ x: stone.x, y: stone.y }));
    for (let i = 0; i < sliding.length; i++) {
      for (let j = i + 1; j < sliding.length; j++) {
        const a = sliding[i]!;
        const b = sliding[j]!;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const distance = Math.hypot(dx, dy);
        if (distance >= STONE_RADIUS * 2) continue;
        const nx = distance > 0.001 ? dx / distance : 1;
        const ny = distance > 0.001 ? dy / distance : 0;
        const overlap = STONE_RADIUS * 2 - distance;
        a.x -= (nx * overlap) / 2;
        a.y -= (ny * overlap) / 2;
        b.x += (nx * overlap) / 2;
        b.y += (ny * overlap) / 2;
        const closing = (a.vx - b.vx) * nx + (a.vy - b.vy) * ny;
        if (closing <= 0) continue;
        // Equal masses: each stone takes half of the exchanged speed.
        const exchange = ((1 + BUMP_RESTITUTION) * closing) / 2;
        a.vx -= nx * exchange;
        a.vy -= ny * exchange;
        b.vx += nx * exchange;
        b.vy += ny * exchange;
        if (closing > 0.5) sound("impact", closing / 4);
      }
    }
    if (!holdsTheBrink) return;
    sliding.forEach((stone, i) => {
      if (!rink.hasIceAt(stone.x, stone.y, elapsedMs) && rink.hasIceAt(before[i]!.x, before[i]!.y, elapsedMs)) Object.assign(stone, before[i]);
    });
  }

  /** The ice's own schedule, heard and called as it happens. */
  function announceIce() {
    const before = elapsedMs - STEP_MS;
    for (const tile of rink.tiles) {
      if (tile.cracksAtMs > before && tile.cracksAtMs <= elapsedMs) sound("crack", 0.5, tile.ring / (RING_COUNT - 1));
    }
    const cracking = new Set(rink.tiles.filter((tile) => rink.stateOf(tile, elapsedMs) !== "solid").map((tile) => tile.ring)).size;
    if (cracking > ringsCracking) {
      ringsCracking = cracking;
      pending.push({ type: "commentary", cue: "moment", names: [], template: "쩌저적! 바깥 빙판이 갈라집니다. 안쪽으로 피하세요!" });
    }
  }

  /** Overdue: the rim cracks in toward whoever is nearest the water, and a little later takes them with it. */
  function hurryOverdue() {
    const overdue = elapsedMs - nextDueAt();
    if (overdue < HURRY_AFTER_MS || elapsedMs - lastHurryAt < HURRY_EVERY_MS) return;
    const nearest = alive().sort((a, b) => margin(a) - margin(b))[0];
    if (!nearest) return;
    lastHurryAt = elapsedMs;
    const collapse = overdue >= COLLAPSE_AFTER_MS;
    rink.hurryRimToward(nearest.x, nearest.y, elapsedMs, collapse ? 0 : HURRY_WARNING_MS, collapse);
    sound("crack", 0.9, 0.9);
  }

  function eliminateFallen() {
    const fallen = alive()
      .filter((stone) => !rink.hasIceAt(stone.x, stone.y, elapsedMs))
      .sort((a, b) => margin(a) - margin(b));
    // If the last stones all go in together, the one least far gone is the survivor.
    const survivors = alive().length - fallen.length;
    const out = survivors === 0 ? fallen.slice(0, -1) : fallen;
    for (const stone of out) {
      const narrowEscape = alive().find((other) => other !== stone && !out.includes(other) && margin(other) < NARROW_ESCAPE_MARGIN);
      stone.alive = false;
      stone.fellAtMs = elapsedMs;
      place(stone);
      // Never crowded out by bumps: every stone that goes in is heard.
      pending.push({ type: "sound", cue: "splash", intensity: stone.slot === 1 ? 1 : 0.7 });
      if (narrowEscape) {
        pending.push({
          type: "commentary",
          cue: "close-finish",
          names: [stone.racer.name, narrowEscape.racer.name],
          template: "{0} 탈락! {1:은/는} 빙판 끝에서 아슬아슬하게 버팁니다!",
        });
      } else if (stone.slot !== 1 && splashLineGate(elapsedMs)) {
        // The shell calls slot 1 itself.
        pending.push({ type: "commentary", cue: "moment", names: [stone.racer.name], template: `풍덩! {0} 탈락, ${stone.slot}번 발언입니다!` });
      }
    }
    const left = alive();
    if (left.length === 1) {
      place(left[0]!);
      pending.push({ type: "sound", cue: "finish", intensity: 1, pitch: 1 });
    } else if (left.length === 2 && !duelCalled && stones.length > 2) {
      duelCalled = true;
      pending.push({
        type: "commentary",
        cue: "moment",
        names: left.map((stone) => stone.racer.name),
        template: "{0:와/과} {1}, 마지막 두 스톤! 먼저 빠지는 쪽이 먼저 발언합니다!",
      });
    }
  }

  function narrate() {
    for (const event of narrator.update(standings(), elapsedMs)) {
      // "Takes the lead" would mislead in a first-out Game Mode: leading here means next into the water.
      if (event.type === "commentary" && event.cue !== "moment" && event.cue !== "close-finish") {
        pending.push({ ...event, template: LEAD_LINES[event.cue] });
      }
    }
  }

  const engine: IceEngine = {
    info,
    get elapsedMs() {
      return elapsedMs;
    },
    get finished() {
      return placedCount === stones.length;
    },
    step() {
      if (engine.finished) return [];
      pending = [];
      soundsThisFrame = 0;
      elapsedMs += STEP_MS;
      if (elapsedMs >= info.watchdogMs) {
        // The watchdog's ruling: whoever is nearest the water speaks first.
        for (const stone of alive().sort((a, b) => b.risk - a.risk)) place(stone);
        return pending;
      }

      const reckless = recklessness();
      announceIce();
      hurryOverdue();
      for (const stone of alive()) {
        steer(stone, reckless);
        dash(stone, reckless);
      }
      const holdsTheBrink = reckless < BRINK_NERVE;
      for (const stone of alive()) {
        stone.vx *= GLIDE;
        stone.vy *= GLIDE;
        const speed = Math.hypot(stone.vx, stone.vy) || 1;
        const reach = 1 + BRINK_PROBE / speed;
        // Until an elimination is due, a stone about to slide off digs in and stops.
        if (holdsTheBrink && !rink.hasIceAt(stone.x + stone.vx * reach, stone.y + stone.vy * reach, elapsedMs)) {
          stone.vx = 0;
          stone.vy = 0;
        }
        stone.x += stone.vx;
        stone.y += stone.vy;
      }
      bump(holdsTheBrink);
      eliminateFallen();
      for (const stone of alive()) stone.risk += (1 - clamp(margin(stone) / SAFE_MARGIN, 0, 1) - stone.risk) * 0.12;
      if (!engine.finished) narrate();
      return pending;
    },
    standings,
    speakingOrder() {
      if (!engine.finished) return null;
      return [...stones].sort((a, b) => a.slot! - b.slot!).map((stone) => stone.racer.name);
    },
    render(ctx, viewport) {
      renderer.draw(ctx, viewport);
    },
    inspect() {
      const states = rink.tiles.map((tile) => ({ tile, state: rink.stateOf(tile, elapsedMs) }));
      const standing = states.filter((entry) => entry.state !== "gone");
      return {
        elapsedMs,
        rink: {
          outerRadius: OUTER_RADIUS,
          holeRadius: HOLE_RADIUS,
          totalTiles: rink.tiles.length,
          solidTiles: states.filter((entry) => entry.state === "solid").length,
          crackingTiles: states.filter((entry) => entry.state === "cracking").length,
          iceEdgeRadius: standing.length === 0 ? HOLE_RADIUS : HOLE_RADIUS + (Math.max(...standing.map((entry) => entry.tile.ring)) + 1) * RING_WIDTH,
          lastTileFallsAtMs: rink.lastTileFallsAtMs,
        },
        stones: stones.map((stone) => ({
          name: stone.racer.name,
          x: stone.x,
          y: stone.y,
          alive: stone.alive,
          overIce: rink.hasIceAt(stone.x, stone.y, elapsedMs),
        })),
      };
    },
  };

  const renderer = createRenderer({ rink, stones, elapsedMs: () => elapsedMs });
  return engine;
}

export const iceBumper: GameMode = {
  info: iceBumperInfo,
  create: (people, seed) => createIceBumper(people, seed),
};
