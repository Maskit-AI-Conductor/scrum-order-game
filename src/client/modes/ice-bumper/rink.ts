/**
 * The 🧊 ice-bumper rink: a ring of ice tiles around a hole, floating on open water.
 *
 * The ice is a polar grid of tiles. Ring by ring from the outside in, tiles crack (a warning)
 * and then fall into the water, so the rink only ever shrinks and is gone before the watchdog:
 * that is what guarantees an ending (spec #2). The centre is the origin.
 */

import type { Rng } from "../../engine/rng";

export const OUTER_RADIUS = 200;
export const HOLE_RADIUS = 96;
export const RING_COUNT = 4;
export const SECTOR_COUNT = 24;
export const RING_WIDTH = (OUTER_RADIUS - HOLE_RADIUS) / RING_COUNT;
export const SECTOR_ANGLE = (Math.PI * 2) / SECTOR_COUNT;

/** How much further a stone will go for a tile nobody else is standing on. */
const CROWDED_COST = RING_WIDTH * 2;

/** How long a tile shows its cracks before it falls. */
export const CRACK_WARNING_MS = 1400;
/** When the outermost ring starts to crack, and how much later each ring inside it follows. */
const FIRST_RING_CRACKS_MS = 4000;
const RING_INTERVAL_MS = 7500;
/** A ring's tiles crack one after another over this long. */
const RING_SPREAD_MS = 5000;
/** The innermost ring holds for the last duel, then goes fast: by then the ending is overdue. */
const LAST_RING_CRACKS_MS = 28_000;
const LAST_RING_SPREAD_MS = 2000;

export interface Tile {
  /** 0 is the innermost ring. */
  ring: number;
  sector: number;
  /** When it starts to crack. */
  cracksAtMs: number;
  /** When it falls into the water. */
  fallsAtMs: number;
}

export type TileState = "solid" | "cracking" | "gone";

export interface Rink {
  readonly tiles: readonly Tile[];
  /** When the last tile falls: after this there is no ice at all. */
  readonly lastTileFallsAtMs: number;
  stateOf(tile: Tile, nowMs: number): TileState;
  /** The tile under (x, y), fallen or not; null over the hole or beyond the rim. */
  tileAt(x: number, y: number): Tile | null;
  /** True while there is ice under (x, y). */
  hasIceAt(x: number, y: number, nowMs: number): boolean;
  /** How far (x, y) is from open water, roughly; 0 or less once it is over water. */
  marginAt(x: number, y: number, nowMs: number): number;
  /**
   * The best place to stand near (x, y): a tile close by with the most ice around it, on a ring
   * that has not started to crack if there still is one, and not one of `taken` (where others
   * already stand). Null once no solid tile is left.
   */
  refugeNear(x: number, y: number, nowMs: number, taken: readonly { x: number; y: number }[]): { x: number; y: number } | null;
  /**
   * Hurries the rim in toward (x, y): the outermost tile still standing in that sector cracks now
   * and falls after `warningMs`. With `through`, every tile from the rim in to (x, y) does. The
   * ice still only goes from the outside in.
   */
  hurryRimToward(x: number, y: number, nowMs: number, warningMs: number, through: boolean): void;
}

function tileCentre(tile: Tile): { x: number; y: number } {
  const radius = HOLE_RADIUS + (tile.ring + 0.5) * RING_WIDTH;
  const angle = (tile.sector + 0.5) * SECTOR_ANGLE;
  return { x: Math.cos(angle) * radius, y: Math.sin(angle) * radius };
}

export function createRink(rng: Rng): Rink {
  const tiles: Tile[] = [];
  for (let ring = 0; ring < RING_COUNT; ring++) {
    const fromOutside = RING_COUNT - 1 - ring;
    const start = ring === 0 ? LAST_RING_CRACKS_MS : FIRST_RING_CRACKS_MS + fromOutside * RING_INTERVAL_MS;
    const spread = ring === 0 ? LAST_RING_SPREAD_MS : RING_SPREAD_MS;
    for (let sector = 0; sector < SECTOR_COUNT; sector++) {
      const cracksAtMs = start + rng() * spread;
      tiles.push({ ring, sector, cracksAtMs, fallsAtMs: cracksAtMs + CRACK_WARNING_MS });
    }
  }
  const tile = (ring: number, sector: number) => tiles[ring * SECTOR_COUNT + ((sector % SECTOR_COUNT) + SECTOR_COUNT) % SECTOR_COUNT]!;

  /** When each ring starts to go: from then on none of it is a place to stay. */
  const ringCracksAtMs = Array.from({ length: RING_COUNT }, (_, ring) =>
    Math.min(...tiles.filter((t) => t.ring === ring).map((t) => t.cracksAtMs)),
  );

  const stateOf = (t: Tile, nowMs: number): TileState => (nowMs >= t.fallsAtMs ? "gone" : nowMs >= t.cracksAtMs ? "cracking" : "solid");

  function tileAt(x: number, y: number): Tile | null {
    const radius = Math.hypot(x, y);
    if (radius < HOLE_RADIUS || radius >= OUTER_RADIUS) return null;
    const angle = (Math.atan2(y, x) + Math.PI * 2) % (Math.PI * 2);
    return tile(Math.floor((radius - HOLE_RADIUS) / RING_WIDTH), Math.min(SECTOR_COUNT - 1, Math.floor(angle / SECTOR_ANGLE)));
  }

  /** How many tiles in a row are still there from `from`, going `step` rings at a time. */
  function iceRun(from: Tile, step: 1 | -1, nowMs: number): number {
    let run = 0;
    for (let ring = from.ring + step; ring >= 0 && ring < RING_COUNT; ring += step) {
      if (stateOf(tile(ring, from.sector), nowMs) === "gone") break;
      run++;
    }
    return run;
  }

  function marginAt(x: number, y: number, nowMs: number): number {
    const under = tileAt(x, y);
    const radius = Math.hypot(x, y);
    if (!under) return radius < HOLE_RADIUS ? radius - HOLE_RADIUS : OUTER_RADIUS - radius;
    if (stateOf(under, nowMs) === "gone") return 0;
    const inTile = radius - (HOLE_RADIUS + under.ring * RING_WIDTH);
    const outward = RING_WIDTH - inTile + iceRun(under, 1, nowMs) * RING_WIDTH;
    const inward = inTile + iceRun(under, -1, nowMs) * RING_WIDTH;
    // Sideways only matters when the tile next door has already gone.
    const angle = (Math.atan2(y, x) + Math.PI * 2) % (Math.PI * 2);
    const inSector = angle - under.sector * SECTOR_ANGLE;
    const ahead = stateOf(tile(under.ring, under.sector + 1), nowMs) === "gone" ? (SECTOR_ANGLE - inSector) * radius : Infinity;
    const behind = stateOf(tile(under.ring, under.sector - 1), nowMs) === "gone" ? inSector * radius : Infinity;
    return Math.min(outward, inward, ahead, behind);
  }

  return {
    tiles,
    lastTileFallsAtMs: Math.max(...tiles.map((t) => t.fallsAtMs)),
    stateOf,
    tileAt,
    hasIceAt(x, y, nowMs) {
      const under = tileAt(x, y);
      return under !== null && stateOf(under, nowMs) !== "gone";
    },
    marginAt,
    refugeNear(x, y, nowMs, taken) {
      // "Intact" ice is on a ring that has not started to go. Once every ring has, any solid tile will do.
      const solid = tiles.filter((t) => stateOf(t, nowMs) === "solid");
      const intact = solid.filter((t) => nowMs < ringCracksAtMs[t.ring]!);
      const isIntact = (t: Tile) => stateOf(t, nowMs) === "solid" && (intact.length === 0 || nowMs < ringCracksAtMs[t.ring]!);
      let best: { x: number; y: number } | null = null;
      let bestCost = Infinity;
      for (const candidate of intact.length > 0 ? intact : solid) {
        const centre = tileCentre(candidate);
        const room =
          (candidate.ring + 1 < RING_COUNT && isIntact(tile(candidate.ring + 1, candidate.sector)) ? 0.5 : 0) +
          (candidate.ring > 0 && isIntact(tile(candidate.ring - 1, candidate.sector)) ? 0.5 : 0) +
          (isIntact(tile(candidate.ring, candidate.sector + 1)) ? 0.5 : 0) +
          (isIntact(tile(candidate.ring, candidate.sector - 1)) ? 0.5 : 0);
        const crowded = taken.some((other) => Math.hypot(centre.x - other.x, centre.y - other.y) < RING_WIDTH);
        const cost = Math.hypot(centre.x - x, centre.y - y) - room * RING_WIDTH + (crowded ? CROWDED_COST : 0);
        if (cost < bestCost) {
          bestCost = cost;
          best = centre;
        }
      }
      return best;
    },
    hurryRimToward(x, y, nowMs, warningMs, through) {
      const under = tileAt(x, y);
      if (!under) return;
      for (let ring = RING_COUNT - 1; ring >= under.ring; ring--) {
        const t = tile(ring, under.sector);
        if (stateOf(t, nowMs) === "gone") continue;
        if (t.fallsAtMs > nowMs + warningMs) {
          t.cracksAtMs = Math.min(t.cracksAtMs, nowMs);
          t.fallsAtMs = nowMs + warningMs;
          ringCracksAtMs[ring] = Math.min(ringCracksAtMs[ring]!, nowMs);
        }
        if (!through) return;
      }
    },
  };
}
