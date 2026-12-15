import { STEP_MS, type EngineEvent, type GameEngine, type GameMode, type Racer } from "../../src/client/engine/contract";
import { styleFor } from "../../src/shared/member-styling";

const NAMES = ["배호연", "박희정", "김시성", "박지호", "권진우", "박정현", "배중호", "손님A", "손님B", "손님C", "손님D"];

/** The first `count` of the eleven people a full lobby can hold: seven Team Members and four Guests. */
export function people(count: number): Racer[] {
  return NAMES.slice(0, count).map((name) => ({ name, ...styleFor(name) }));
}

export interface Simulated {
  speakingOrder: string[] | null;
  seconds: number;
  events: EngineEvent[];
}

/** Runs a whole Scrum Race headlessly. Gives up a little past the watchdog so a hang fails instead of spinning. */
export function simulate(mode: GameMode, racers: readonly Racer[], seed: number, eachFrame?: (engine: GameEngine) => void): Simulated {
  const engine = mode.create(racers, seed);
  const events: EngineEvent[] = [];
  const maxFrames = Math.ceil((engine.info.watchdogMs + 2000) / STEP_MS);
  for (let frame = 0; frame < maxFrames && !engine.finished; frame++) {
    events.push(...engine.step());
    eachFrame?.(engine);
  }
  return { speakingOrder: engine.speakingOrder(), seconds: engine.elapsedMs / 1000, events };
}
