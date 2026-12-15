/**
 * The Game Mode catalogue and registry.
 * The catalogue describes all seven Game Modes; a Game Mode becomes playable when its module
 * registers an engine for it. Adding one is: implement `GameMode`, register it in modes/index.ts.
 */

import { GAME_MODE_IDS, type GameModeId } from "../../shared/game-modes";
import { DEFAULT_TARGET_SECONDS, DEFAULT_WATCHDOG_MS, type GameMode, type GameModeInfo } from "./contract";

function describe(
  id: GameModeId,
  emoji: string,
  name: string,
  description: string,
  rulePolarity: GameModeInfo["rulePolarity"] = "first-in",
): GameModeInfo {
  return { id, emoji, name, description, rulePolarity, targetSeconds: { ...DEFAULT_TARGET_SECONDS }, watchdogMs: DEFAULT_WATCHDOG_MS };
}

export const GAME_MODE_CATALOG: Readonly<Record<GameModeId, GameModeInfo>> = {
  "marble-pinball": describe("marble-pinball", "🔮", "리얼 마블 핀볼", "진짜 유리구슬처럼 떨어지는 5단 코스. 먼저 골인하면 먼저 발언!"),
  "duck-derby": describe("duck-derby", "🦆", "급류 덕 더비", "급류와 소용돌이를 타고 폭포까지 떠내려가는 오리 경주."),
  "ghost-ladder": describe("ghost-ladder", "🪜", "동시 질주 사다리", "모두가 동시에 타는 사다리. 안개 속 다리가 순서를 가릅니다."),
  "track-sprint": describe("track-sprint", "🏇", "픽셀 트랙 스프린트", "막판 200m 스퍼트로 뒤집히는 횡스크롤 단거리 경주."),
  "plinko-drop": describe("plinko-drop", "🎯", "파칭코 핀 드롭", "14줄 핀 사이로 딩동댕 떨어지는 운빨 낙하."),
  "balloon-ascent": describe("balloon-ascent", "🎈", "풍선 로켓 상승 레이스", "상승 기류와 돌풍을 뚫고 성층권까지 올라가는 풍선 경주."),
  "ice-bumper": describe("ice-bumper", "🧊", "도넛 빙판 서바이벌", "줄어드는 빙판 위 컬링 스톤 서바이벌. 먼저 떨어지면 먼저 발언!", "first-out"),
};

export interface GameModeRegistry {
  register(mode: GameMode): void;
  get(id: GameModeId): GameMode | undefined;
  /** Ids of the Game Modes that can be played, in catalogue order. */
  available(): GameModeId[];
}

export function createRegistry(): GameModeRegistry {
  const modes = new Map<GameModeId, GameMode>();
  return {
    register(mode) {
      if (modes.has(mode.info.id)) throw new Error(`Game Mode already registered: ${mode.info.id}`);
      modes.set(mode.info.id, mode);
    },
    get: (id) => modes.get(id),
    available: () => GAME_MODE_IDS.filter((id) => modes.has(id)),
  };
}
