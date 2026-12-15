/**
 * Shared commentary cues every Game Mode gets for free: who took the lead, who overtook whom.
 * A Game Mode feeds it the standings each frame; it holds back flicker and rate-limits itself.
 */

import type { EngineEvent, Standing } from "./contract";

export interface Narrator {
  update(standings: readonly Standing[], elapsedMs: number): EngineEvent[];
}

export function createNarrator(options: { holdMs?: number; minGapMs?: number } = {}): Narrator {
  const holdMs = options.holdMs ?? 350;
  const minGapMs = options.minGapMs ?? 2200;
  let front: string | null = null;
  let frontIndex = 0;
  let challenger: string | null = null;
  let challengerSince = 0;
  let lastCueAt = -Infinity;

  return {
    update(standings, elapsedMs) {
      // The contested position: first place until someone is placed, then the head of those still racing.
      const index = standings.findIndex((s) => s.slot === null);
      const head = index === -1 ? null : standings[index]!.name;
      if (head === null) return [];
      if (index !== frontIndex) {
        frontIndex = index;
        front = head;
        challenger = null;
        return [];
      }
      if (front === null) {
        front = head;
        return [];
      }
      if (head === front) {
        challenger = null;
        return [];
      }
      if (head !== challenger) {
        challenger = head;
        challengerSince = elapsedMs;
        return [];
      }
      if (elapsedMs - challengerSince < holdMs) return [];
      const previous = front;
      front = head;
      challenger = null;
      if (elapsedMs - lastCueAt < minGapMs) return [];
      lastCueAt = elapsedMs;
      return [{ type: "commentary", cue: index === 0 ? "lead-change" : "overtake", names: [head, previous] }];
    },
  };
}
