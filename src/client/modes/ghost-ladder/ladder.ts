/**
 * The 🪜 ghost-ladder: a simultaneous Amidakuji.
 *
 *   start columns → rows of fog rungs (bridges and decoys) → slots 1st..Nth
 *
 * A bridge joins two neighbouring columns at a height no other rung on those columns shares, so
 * walking the ladder down only ever swaps neighbours. Whatever the layout, the start columns
 * therefore map one-to-one onto the slots. Escalators lie on a column between two rows of rungs
 * and change pace only. Distances are px; depth grows downward from the start line.
 */

import { shuffled, type Rng } from "../../engine/rng";

export const LADDER_WIDTH = 520;

const ROWS = 13;
const FIRST_ROW = 190;
const ROW_GAP = 180;
/** A rung sits this far above or below its row, at most. */
const RUNG_JITTER = 18;
/** Open ladder between the last row and the slots. */
const LAST_STRETCH = 150;
const SIDE_MARGIN = 38;
const MAX_COLUMN_GAP = 150;
/** How often a gap between two columns holds a fog rung in a row, and how often that rung is a real bridge. */
const RUNG_CHANCE = 0.55;
const BRIDGE_CHANCE = 0.68;
const MIN_BRIDGES = 3;
/** An escalator keeps this clear of the rows above and below it. */
const ESCALATOR_INSET = 30;
const ESCALATOR_PACE = 2.2;
const ESCALATORS_PER_PERSON = 0.8;

export interface Rung {
  row: number;
  /** The left of the two columns it joins. */
  left: number;
  y: number;
  /** A real bridge, or a decoy: fog with nothing behind it. */
  bridge: boolean;
  revealedAtMs: number | null;
  crossedAtMs: number | null;
}

export interface Escalator {
  column: number;
  from: number;
  to: number;
}

export interface Point {
  x: number;
  y: number;
}

/** One straight piece of a route: down a column, or across a bridge. */
export interface Leg {
  from: Point;
  to: Point;
  length: number;
  /** How far along the route it starts. */
  startsAt: number;
  /** Speed here, as a multiple of a runner's own pace. */
  pace: number;
  /** The bridge being crossed, if this leg crosses one. */
  rung: Rung | null;
  /** The escalator being ridden, if any. */
  escalator: Escalator | null;
  /** The column descended, or the column a crossing leads to. */
  column: number;
}

export interface Route {
  legs: Leg[];
  length: number;
  /** The route's length at pace 1: what it costs to run. */
  effort: number;
  /** The bottom column it ends in. */
  landsIn: number;
}

export interface Ladder {
  /** The x of each column. */
  columns: number[];
  depth: number;
  rungs: Rung[];
  escalators: Escalator[];
  /** The slot (1-based) at the foot of each column. */
  slots: number[];
  /** The way down from a start column: every bridge met is crossed. */
  routeFrom(column: number): Route;
}

/** Whether `rung` has an end on `column`. */
export function touches(rung: Rung, column: number): boolean {
  return rung.left === column || rung.left + 1 === column;
}

export function buildLadder(rng: Rng, count: number): Ladder {
  const gaps = Math.max(1, count - 1);
  const columnGap = Math.min(MAX_COLUMN_GAP, (LADDER_WIDTH - SIDE_MARGIN * 2) / gaps);
  const firstColumn = (LADDER_WIDTH - columnGap * (count - 1)) / 2;
  const columns = Array.from({ length: count }, (_, i) => firstColumn + columnGap * i);
  const rowY = (row: number) => FIRST_ROW + row * ROW_GAP;
  const depth = rowY(ROWS - 1) + RUNG_JITTER + LAST_STRETCH;

  const rungs: Rung[] = [];
  for (let row = 0; row < ROWS; row++) {
    const lefts: number[] = [];
    for (let left = 0; left < count - 1; left++) {
      if (rng() >= RUNG_CHANCE) continue;
      lefts.push(left);
      // Two rungs in a row never share a column.
      left++;
    }
    if (lefts.length === 0 && count > 1) lefts.push(Math.floor(rng() * gaps));
    for (const left of lefts) {
      rungs.push({ row, left, y: rowY(row) + (rng() * 2 - 1) * RUNG_JITTER, bridge: rng() < BRIDGE_CHANCE, revealedAtMs: null, crossedAtMs: null });
    }
  }
  const decoys = shuffled(rungs.filter((rung) => !rung.bridge), rng);
  for (let bridges = rungs.length - decoys.length; bridges < MIN_BRIDGES && decoys.length > 0; bridges++) decoys.pop()!.bridge = true;

  const bands = columns.flatMap((_, column) => Array.from({ length: ROWS - 1 }, (_, row) => ({ column, row })));
  const escalatorCount = Math.max(2, Math.round(count * ESCALATORS_PER_PERSON));
  const escalators: Escalator[] = shuffled(bands, rng)
    .slice(0, escalatorCount)
    .map(({ column, row }) => ({ column, from: rowY(row) + RUNG_JITTER + ESCALATOR_INSET, to: rowY(row + 1) - RUNG_JITTER - ESCALATOR_INSET }));

  const slots = shuffled(columns.map((_, i) => i + 1), rng);
  const bridges = rungs.filter((rung) => rung.bridge).sort((a, b) => a.y - b.y);

  function routeFrom(start: number): Route {
    const legs: Leg[] = [];
    let column = start;
    let at: Point = { x: columns[start]!, y: 0 };
    let length = 0;
    let effort = 0;

    function leg(to: Point, pace: number, rung: Rung | null, escalator: Escalator | null, toColumn: number) {
      const legLength = Math.abs(to.x - at.x) + Math.abs(to.y - at.y);
      if (legLength > 0) {
        legs.push({ from: at, to, length: legLength, startsAt: length, pace, rung, escalator, column: toColumn });
        length += legLength;
        effort += legLength / pace;
      }
      at = to;
    }

    function descendTo(y: number) {
      const x = columns[column]!;
      const riding = escalators.filter((e) => e.column === column && e.from >= at.y && e.to <= y).sort((a, b) => a.from - b.from);
      for (const escalator of riding) {
        leg({ x, y: escalator.from }, 1, null, null, column);
        leg({ x, y: escalator.to }, ESCALATOR_PACE, null, escalator, column);
      }
      leg({ x, y }, 1, null, null, column);
    }

    for (const rung of bridges) {
      if (!touches(rung, column)) continue;
      descendTo(rung.y);
      column = rung.left === column ? column + 1 : column - 1;
      leg({ x: columns[column]!, y: rung.y }, 1, rung, null, column);
    }
    descendTo(depth);
    return { legs, length, effort, landsIn: column };
  }

  return { columns, depth, rungs, escalators, slots, routeFrom };
}

/** The leg a runner is on once it has gone `travelled` along a route. */
function legAt(route: Route, travelled: number): Leg {
  return route.legs.find((leg) => travelled < leg.startsAt + leg.length) ?? route.legs.at(-1)!;
}

/** Where on the ladder `travelled` along a route is. */
export function pointAt(route: Route, travelled: number): Point {
  const leg = legAt(route, travelled);
  const along = Math.max(0, Math.min(1, (travelled - leg.startsAt) / leg.length));
  return { x: leg.from.x + (leg.to.x - leg.from.x) * along, y: leg.from.y + (leg.to.y - leg.from.y) * along };
}
