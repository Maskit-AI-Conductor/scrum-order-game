/** Opens the arcade against a stubbed API, and reads what a person at the meeting would see. */
import { expect, type Page } from "@playwright/test";

export const TEAM = ["배호연", "박희정", "김시성", "박지호", "권진우", "박정현", "배중호"] as const;

export const GAME_MODES = [
  { id: "marble-pinball", name: "리얼 마블 핀볼", emoji: "🔮" },
  { id: "duck-derby", name: "급류 덕 더비", emoji: "🦆" },
  { id: "ghost-ladder", name: "동시 질주 사다리", emoji: "🪜" },
  { id: "track-sprint", name: "픽셀 트랙 스프린트", emoji: "🏇" },
  { id: "plinko-drop", name: "파칭코 핀 드롭", emoji: "🎯" },
  { id: "balloon-ascent", name: "풍선 로켓 상승 레이스", emoji: "🎈" },
  { id: "ice-bumper", name: "도넛 빙판 서바이벌", emoji: "🧊" },
] as const;

export type GameModeId = (typeof GAME_MODES)[number]["id"];

export interface SavedRun {
  at: string;
  gameMode: string;
  rulePolarity: string;
  speakingOrder: string[];
}

export interface Arcade {
  /** Every Scrum Race the page has saved to Run History, oldest first. */
  saved: SavedRun[];
  /** Console errors and uncaught exceptions seen so far. */
  errors: string[];
}

export interface ArcadeOptions {
  /** Team Members on leave today. */
  onLeave?: readonly string[];
  /** When the roster was last synced; defaults to now. */
  syncedAt?: Date;
  /** Make GET /api/roster fail. */
  rosterFails?: boolean;
  /** Pin the Scrum Race's seed, so a run is repeatable. */
  seed?: number;
  /** The Game Mode this browser showed on its last visit. */
  lastMode?: GameModeId;
}

export async function openArcade(page: Page, options: ArcadeOptions = {}): Promise<Arcade> {
  const arcade: Arcade = { saved: [], errors: [] };
  page.on("console", (message) => {
    if (message.type() === "error") arcade.errors.push(message.text());
  });
  page.on("pageerror", (error) => arcade.errors.push(String(error)));

  // The web font is the page's only outside request: keep the suite off the network.
  await page.route("https://cdn.jsdelivr.net/**", (route) => route.fulfill({ status: 200, contentType: "text/css", body: "" }));
  await page.route("**/api/roster", (route) =>
    options.rosterFails
      ? route.abort()
      : route.fulfill({
          json: {
            members: TEAM.map((name) => ({ name, team: "마스킷", onLeaveToday: options.onLeave?.includes(name) ?? false, emoji: "", color: "" })),
            syncedAt: (options.syncedAt ?? new Date()).toISOString(),
          },
        }),
  );
  await page.route("**/api/history", async (route) => {
    if (route.request().method() === "POST") {
      const run = route.request().postDataJSON() as SavedRun;
      arcade.saved.push(run);
      await route.fulfill({ status: 201, json: { ok: true, run } });
    } else {
      await route.fulfill({ json: { runs: [...arcade.saved].reverse() } });
    }
  });
  await page.addInitScript((lastMode) => {
    if (lastMode && !sessionStorage.getItem("e2e:visited")) localStorage.setItem("scrum-race:last-mode", lastMode);
    sessionStorage.setItem("e2e:visited", "1");
    // What "copy" puts on the clipboard, readable without clipboard permissions.
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: async (text: string) => void ((window as unknown as { copied: string }).copied = text) },
      configurable: true,
    });
  }, options.lastMode ?? null);

  await page.goto(options.seed === undefined ? "/" : `/?seed=${options.seed}`);
  // The lobby is ready once the roster has been read (or has failed).
  await expect(page.locator("#roster-note")).not.toHaveText("오피스 명단을 불러오는 중…");
  return arcade;
}

/** The id of the Game Mode the lobby is showing. */
export async function shownMode(page: Page): Promise<string> {
  return (await page.locator("#mode-card").getAttribute("data-mode")) ?? "";
}

export const person = (page: Page, name: string) => page.locator(`#roster .person[data-name="${name}"]`);
