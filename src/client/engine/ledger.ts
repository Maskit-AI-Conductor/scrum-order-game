/**
 * The placings ledger for a first-in Game Mode whose people cover a distance to a finish.
 * It owns who has which speaking slot, so a Game Mode only has to move people and say how far
 * each one has got.
 */

import type { EngineEvent, Racer, Standing } from "./contract";
import { clamp } from "./drift";

export interface Entrant {
  racer: Racer;
  /** Speaking slot once placed, otherwise null. */
  slot: number | null;
}

export interface Ledger<E extends Entrant> {
  readonly finished: boolean;
  /** Everyone still racing, front-runner first. */
  racing(): E[];
  /** How far the back-marker still has to go; 0 once everyone is placed. */
  remainingOfLast(): number;
  /** Places everyone who has covered the whole course, front-runner first. Returns them. */
  crossFinish(atMs: number, events: EngineEvent[]): E[];
  /** The watchdog's ruling: everyone still racing is placed by how far they got. */
  resolveByProgress(atMs: number, events: EngineEvent[]): E[];
  standings(): Standing[];
  speakingOrder(): string[] | null;
}

export function createLedger<E extends Entrant>(
  entrants: readonly E[],
  course: {
    /** The whole distance from start to finish. */
    span: number;
    /** How much of it `entrant` has covered. */
    covered(entrant: E): number;
    /** A chaser this close behind a finisher makes it a close finish. */
    closeFinishDistance: number;
  },
): Ledger<E> {
  let placedCount = 0;

  const racing = () => entrants.filter((e) => e.slot === null).sort((a, b) => course.covered(b) - course.covered(a));

  function place(entrant: E, atMs: number, events: EngineEvent[]) {
    entrant.slot = ++placedCount;
    events.push({ type: "placement", name: entrant.racer.name, slot: entrant.slot, atMs });
    events.push({ type: "sound", cue: "finish", intensity: entrant.slot === 1 ? 1 : 0.6, pitch: Math.min(1, entrant.slot / entrants.length) });
  }

  return {
    get finished() {
      return placedCount === entrants.length;
    },
    racing,
    remainingOfLast() {
      const last = racing().at(-1);
      return last ? Math.max(0, course.span - course.covered(last)) : 0;
    },
    crossFinish(atMs, events) {
      const crossing = racing().filter((e) => course.covered(e) >= course.span);
      crossing.forEach((entrant, i) => {
        place(entrant, atMs, events);
        // Whoever is right behind: crossing in this same frame, or just short of the line.
        const chaser = crossing[i + 1] ?? racing().find((e) => course.span - course.covered(e) < course.closeFinishDistance);
        if (chaser) events.push({ type: "commentary", cue: "close-finish", names: [entrant.racer.name, chaser.racer.name] });
      });
      return crossing;
    },
    resolveByProgress(atMs, events) {
      const left = racing();
      for (const entrant of left) place(entrant, atMs, events);
      return left;
    },
    standings() {
      const placed = entrants.filter((e) => e.slot !== null).sort((a, b) => a.slot! - b.slot!);
      return [...placed, ...racing()].map((e) => ({
        name: e.racer.name,
        progress: e.slot !== null ? 1 : clamp(course.covered(e) / course.span, 0, 0.999),
        slot: e.slot,
      }));
    },
    speakingOrder() {
      if (placedCount !== entrants.length) return null;
      return [...entrants].sort((a, b) => a.slot! - b.slot!).map((e) => e.racer.name);
    },
  };
}
