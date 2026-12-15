/** Run History as the arcade reads it: streaks, weekly counts, and the copied Speaking Order. Pure. */

import type { GameModeId, RulePolarity } from "../../shared/game-modes";
import { koreaDate, koreaWeekStart, koreaWeekday } from "../../shared/korea-time";

/** One finished Scrum Race, as the history API stores it. */
export interface Run {
  at: string;
  gameMode: GameModeId;
  rulePolarity: RulePolarity;
  speakingOrder: string[];
}

export interface Streak {
  name: string;
  count: number;
}

function streakOf(runs: readonly Run[], pick: (order: readonly string[]) => string | undefined): Streak | null {
  const name = runs[0] ? pick(runs[0].speakingOrder) : undefined;
  if (name === undefined) return null;
  let count = 0;
  for (const run of runs) {
    if (pick(run.speakingOrder) !== name) break;
    count++;
  }
  return count >= 2 ? { name, count } : null;
}

/** Current streaks of speaking first and last (2 or more), from runs newest first. */
export function speakerStreaks(runs: readonly Run[]): { first: Streak | null; last: Streak | null } {
  return { first: streakOf(runs, (order) => order[0]), last: streakOf(runs, (order) => order.at(-1)) };
}

/** Streak tags by name for a Speaking Order just produced, given the earlier runs (newest first). */
export function streakTags(speakingOrder: readonly string[], earlier: readonly Run[]): Record<string, string> {
  const justNow: Run = { at: "", gameMode: "marble-pinball", rulePolarity: "first-in", speakingOrder: [...speakingOrder] };
  const { first, last } = speakerStreaks([justNow, ...earlier]);
  const tags: Record<string, string> = {};
  if (first) tags[first.name] = `${first.count}연속 1번`;
  if (last) tags[last.name] = `${last.count}연속 마지막`;
  return tags;
}

/** How often each person spoke first this week (weeks start Monday, Korea time), most first. */
export function weeklyFirstCounts(runs: readonly Run[], now: Date): Streak[] {
  const thisWeek = koreaWeekStart(now);
  const counts = new Map<string, number>();
  for (const run of runs) {
    const first = run.speakingOrder[0];
    if (first === undefined || koreaWeekStart(new Date(run.at)) !== thisWeek) continue;
    counts.set(first, (counts.get(first) ?? 0) + 1);
  }
  return [...counts].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count);
}

/** "12/15(화)" in Korea time. */
export function shortKoreaDate(instant: Date): string {
  const [, month, day] = koreaDate(instant).split("-");
  return `${Number(month)}/${Number(day)}(${koreaWeekday(instant)})`;
}

/** Meeting-neutral text for pasting into chat: a dated heading naming the Game Mode, then the order. */
export function copyText(
  speakingOrder: readonly { name: string; emoji: string }[],
  gameMode: { emoji: string; name: string },
  now: Date,
): string {
  const heading = `🏁 ${shortKoreaDate(now)} 발언 순서 · ${gameMode.emoji} ${gameMode.name}`;
  return [heading, ...speakingOrder.map((person, i) => `${i + 1}. ${person.emoji} ${person.name}`)].join("\n");
}
