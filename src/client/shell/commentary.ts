/**
 * Korean live commentary: turns an engine's commentary cues into lines, and paces them so
 * they never pile up. Pure; the DOM lives in app.ts.
 */

import type { EngineEvent } from "../engine/contract";

export type Particle = "이/가" | "은/는" | "을/를" | "와/과";

/** `name` followed by the right form of `particle`, chosen by the name's final consonant. */
export function withParticle(name: string, particle: Particle): string {
  const [withFinal, withoutFinal] = particle === "와/과" ? ["과", "와"] : (particle.split("/") as [string, string]);
  const last = name.charCodeAt(name.length - 1);
  const isHangul = last >= 0xac00 && last <= 0xd7a3;
  if (!isHangul) return `${name}${withFinal}(${withoutFinal})`;
  return name + ((last - 0xac00) % 28 === 0 ? withoutFinal : withFinal);
}

/** Fills "{0}" and "{0:이/가}" placeholders with names. */
export function fillTemplate(template: string, names: readonly string[]): string {
  return template.replace(/\{(\d)(?::([^}]+))?\}/g, (_match, index: string, particle?: string) => {
    const name = names[Number(index)] ?? "";
    return particle ? withParticle(name, particle as Particle) : name;
  });
}

type CommentaryEvent = Extract<EngineEvent, { type: "commentary" }>;

const SHARED_LINES: Readonly<Record<Exclude<CommentaryEvent["cue"], "moment">, readonly string[]>> = {
  "lead-change": [
    "{0:이/가} 선두로 치고 나갑니다!",
    "선두가 바뀝니다! 지금 1위는 {0}!",
    "{0}, 맨 앞으로 올라섭니다!",
  ],
  overtake: [
    "{0:이/가} {1:을/를} 추월합니다!",
    "{0}, {1:을/를} 제치고 올라옵니다!",
    "{1:은/는} 밀려나고 {0:이/가} 앞서갑니다!",
  ],
  "close-finish": [
    "{0:와/과} {1}, 간발의 차이입니다!",
    "사진 판독급 접전! {0:이/가} 한 끗 차로 먼저 들어옵니다!",
    "{0}, {1:을/를} 코앞에서 따돌립니다!",
  ],
};

/** The line for a commentary cue: the Game Mode's own wording if it gave one, else a shared line. `random` picks among variants. */
export function lineFor(event: CommentaryEvent, random: () => number): string {
  if (event.cue === "moment" || event.template) return fillTemplate(event.template ?? "", event.names);
  const variants = SHARED_LINES[event.cue];
  const template = variants[Math.min(variants.length - 1, Math.floor(random() * variants.length))]!;
  return fillTemplate(template, event.names);
}

export interface CommentaryQueue {
  push(line: string, nowMs: number): void;
  /** The line to show now, or null to keep showing the current one. */
  next(nowMs: number): string | null;
}

export function createCommentaryQueue(options: { minGapMs: number; maxWaiting: number; staleAfterMs: number }): CommentaryQueue {
  let waiting: { line: string; at: number }[] = [];
  let lastShownAt = -Infinity;
  return {
    push(line, nowMs) {
      if (!line) return;
      waiting.push({ line, at: nowMs });
      if (waiting.length > options.maxWaiting) waiting = waiting.slice(-options.maxWaiting);
    },
    next(nowMs) {
      if (nowMs - lastShownAt < options.minGapMs) return null;
      waiting = waiting.filter((entry) => nowMs - entry.at <= options.staleAfterMs);
      const entry = waiting.shift();
      if (!entry) return null;
      lastShownAt = nowMs;
      return entry.line;
    },
  };
}
