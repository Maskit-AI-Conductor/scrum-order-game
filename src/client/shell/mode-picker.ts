import type { GameModeId } from "../../shared/game-modes";

/**
 * A uniformly random Game Mode out of `available`, never `exclude` (the one shown last or
 * showing now) unless it is the only one there is. Null when nothing is available.
 */
export function pickGameMode(
  available: readonly GameModeId[],
  exclude: GameModeId | null,
  random: () => number,
): GameModeId | null {
  if (available.length === 0) return null;
  const others = available.filter((id) => id !== exclude);
  const pool = others.length > 0 ? others : available;
  return pool[Math.min(pool.length - 1, Math.floor(random() * pool.length))]!;
}
