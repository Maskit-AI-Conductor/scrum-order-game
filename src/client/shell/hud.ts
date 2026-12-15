/** The live HUD's view of a Scrum Race. Pure; app.ts paints it. */

import type { RulePolarity } from "../../shared/game-modes";
import type { Racer, Standing } from "../engine/contract";

export interface HudRow {
  rank: number;
  name: string;
  emoji: string;
  color: string;
  /** 0..100 */
  percent: number;
  placed: boolean;
}

export function hudRows(standings: readonly Standing[], racers: readonly Racer[]): HudRow[] {
  const byName = new Map(racers.map((r) => [r.name, r]));
  return standings.map((standing, i) => ({
    rank: i + 1,
    name: standing.name,
    emoji: byName.get(standing.name)?.emoji ?? "❔",
    color: byName.get(standing.name)?.color ?? "#B0B0B0",
    percent: Math.round(standing.progress * 100),
    placed: standing.slot !== null,
  }));
}

/** 0..1: how far the Scrum Race as a whole has got. */
export function raceProgress(standings: readonly Standing[]): number {
  if (standings.length === 0) return 0;
  return standings.reduce((sum, s) => sum + s.progress, 0) / standings.length;
}

/** How a Game Mode's Rule Polarity is stated: `text` on a badge, `detail` where there is room for a sentence. */
export function polarityBadge(polarity: RulePolarity): { text: string; detail: string; unusual: boolean } {
  return polarity === "first-out"
    ? { text: "⚠️ 먼저 탈락 = 먼저 발언", detail: "먼저 탈락한 순서대로 1번부터 발언하고, 최후 생존자가 마지막에 발언합니다.", unusual: true }
    : { text: "🏁 먼저 골인 = 먼저 발언", detail: "먼저 골인한 순서대로 발언합니다.", unusual: false };
}
