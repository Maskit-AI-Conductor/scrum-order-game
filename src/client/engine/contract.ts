/**
 * The GameEngine contract: the one interface all seven Game Modes implement (ADR-0002).
 * The arcade shell knows only this file, never an individual Game Mode's internals.
 */

import type { GameModeId, RulePolarity } from "../../shared/game-modes";

/** One person in a Scrum Race, with the styling every Game Mode draws them in. */
export interface Racer {
  name: string;
  emoji: string;
  color: string;
}

/** One frame of a Scrum Race. Engines advance in exactly this step, drawn or not. */
export const STEP_MS = 1000 / 60;

/** What a Game Mode declares about itself. */
export interface GameModeInfo {
  id: GameModeId;
  emoji: string;
  /** Korean display name, without the emoji. */
  name: string;
  /** One line shown in the lobby before the start. */
  description: string;
  rulePolarity: RulePolarity;
  /** GO! to the last placement, in seconds. */
  targetSeconds: { min: number; max: number };
  /** After this long, anyone unplaced is placed by current progress so a Scrum Race cannot hang. */
  watchdogMs: number;
}

export type CommentaryCue = "lead-change" | "overtake" | "close-finish" | "moment";

export type SoundCue = "impact" | "peg" | "bell" | "crack" | "splash" | "whoosh" | "finish" | "slowmo";

export type EngineEvent =
  /** `name` takes speaking slot `slot` (1-based). Rule Polarity is already applied. */
  | { type: "placement"; name: string; slot: number; atMs: number }
  /**
   * `names` fill the cue's line in order. A "moment" carries its own Korean `template`,
   * e.g. "{0:이/가} 버킷 휠에 올라탔습니다!" (see shell/commentary). Any other cue may carry one
   * too, replacing the shared line: a first-out Game Mode must, since "takes the lead" there
   * means next out.
   */
  | { type: "commentary"; cue: CommentaryCue; names: string[]; template?: string }
  /** `intensity` 0..1 scales loudness; `pitch` 0..1 picks a note where the cue is tonal. */
  | { type: "sound"; cue: SoundCue; intensity: number; pitch?: number };

/** Where one person stands right now. */
export interface Standing {
  name: string;
  /** 0 at the start, 1 once placed. */
  progress: number;
  /** Speaking slot once placed, otherwise null. */
  slot: number | null;
}

export interface Viewport {
  width: number;
  height: number;
}

export interface GameEngine {
  readonly info: GameModeInfo;
  /** Time since GO!, in ms of frames stepped. */
  readonly elapsedMs: number;
  /** True once every person has a speaking slot. */
  readonly finished: boolean;
  /** Advance one STEP_MS frame. Never draws. Returns what happened during it. */
  step(): EngineEvent[];
  /** Everyone, in the Speaking Order as it would stand if the Scrum Race ended now. */
  standings(): Standing[];
  /** The complete Speaking Order once finished, otherwise null. */
  speakingOrder(): string[] | null;
  /** Draw the current state. Reads state only: drawing never changes the Scrum Race. */
  render(ctx: CanvasRenderingContext2D, viewport: Viewport): void;
}

export interface GameMode {
  readonly info: GameModeInfo;
  /** The same people and seed always produce the same Scrum Race. */
  create(people: readonly Racer[], seed: number): GameEngine;
}

/** The default watchdog (spec #2): a little after the 24 to 32 s window. */
export const DEFAULT_WATCHDOG_MS = 36_000;
export const DEFAULT_TARGET_SECONDS = { min: 24, max: 32 } as const;
