/**
 * Seam 4: every Game Mode played from its chip to the result, in a real browser, with the API
 * stubbed and the seed pinned. Asserts only what is on screen and what the page sends.
 */
import { expect, test, type Page } from "@playwright/test";
import { GAME_MODES, TEAM, openArcade, type GameModeId } from "./support/arcade";

const SEED = 2026;
/** The pacing window (spec #2), as the page's own race clock reports it. */
const PACING_SECONDS = { min: 24, max: 32 };
/** The same Scrum Race on the wall clock: the window, with room for a busy machine's frames. */
const WALL_SECONDS = { min: 18, max: 38 };
const MATTER_MODES: readonly GameModeId[] = ["marble-pinball", "plinko-drop"];

interface HudSample {
  at: number;
  rows: { name: string; percent: number; placed: boolean }[];
}

interface Watched {
  hudSamples: HudSample[];
  /** What the rule badge above the stage read at each HUD sample; "" if it was not visible. */
  ruleBadges: string[];
  /** Every label the countdown showed, in order. */
  countdown: string[];
}

/** Starts noting what the countdown shows, and the live HUD four times a second, until the page is closed. */
async function watchRace(page: Page) {
  await page.evaluate(() => {
    const samples: unknown[] = [];
    const countdown: string[] = [];
    const ruleBadges: string[] = [];
    Object.assign(window, { watched: { hudSamples: samples, countdown, ruleBadges } });
    // Each label is up for half a second: note them as they change rather than racing to read them.
    const overlay = document.getElementById("countdown")!;
    new MutationObserver(() => {
      const label = overlay.textContent ?? "";
      if (!overlay.hidden && label !== countdown.at(-1)) countdown.push(label);
    }).observe(overlay, { childList: true, characterData: true, subtree: true, attributes: true });
    setInterval(() => {
      if (document.getElementById("race")?.hidden) return;
      const rows = [...document.querySelectorAll("#hud li")].map((row) => ({
        name: (row.querySelector(".nm")?.textContent ?? "").replace(" ✓", ""),
        percent: parseFloat(row.querySelector<HTMLElement>("i")?.style.width ?? "0"),
        placed: row.classList.contains("placed"),
      }));
      samples.push({ at: performance.now(), rows });
      const badge = document.getElementById("race-polarity")!;
      ruleBadges.push(badge.checkVisibility() ? (badge.textContent ?? "") : "");
    }, 250);
  });
}

const watched = (page: Page) => page.evaluate(() => (window as unknown as { watched: Watched }).watched);

for (const mode of GAME_MODES) {
  test(`${mode.emoji} ${mode.id} plays from its chip to a complete Speaking Order inside the pacing window`, async ({ page }) => {
    const arcade = await openArcade(page, { seed: SEED });
    await page.locator(`#chips .chip[data-mode="${mode.id}"]`).click();
    await expect(page.locator("#count")).toHaveText("7명 참가");
    await watchRace(page);
    await page.locator("#start").click();

    // A snappy 3-2-1-GO!, with the Game Mode and its rule named above the stage.
    const countdown = page.locator("#countdown");
    await expect(countdown).toBeVisible();
    await expect(page.locator("#race-mode")).toHaveText(`${mode.emoji} ${mode.name}`);
    await expect(countdown).toHaveText("GO!");
    await expect(countdown).toBeHidden();
    const go = Date.now();
    expect((await watched(page)).countdown).toEqual(["3", "2", "1", "GO!"]);

    const firstOut = mode.id === "ice-bumper";
    const ruleBadge = page.locator("#race-polarity");
    await expect(ruleBadge).toHaveText(firstOut ? "⚠️ 먼저 탈락 = 먼저 발언" : "🏁 먼저 골인 = 먼저 발언");
    await expect(page.locator("#hud li")).toHaveCount(7);

    // Mid-race the rule is still on screen and the commentary is talking.
    await page.waitForTimeout(8000);
    await expect(ruleBadge).toBeVisible();
    await expect(page.locator("#commentary-line")).not.toHaveText("출발했습니다!");
    await expect(page.locator("#result")).toBeHidden();

    await expect(page.locator("#result")).toBeVisible({ timeout: 45_000 });
    const wallSeconds = (Date.now() - go) / 1000;
    expect(wallSeconds).toBeGreaterThanOrEqual(WALL_SECONDS.min);
    expect(wallSeconds).toBeLessThanOrEqual(WALL_SECONDS.max);
    const raceSeconds = parseFloat(await page.locator("#race-time").innerText());
    expect(raceSeconds).toBeGreaterThanOrEqual(PACING_SECONDS.min);
    expect(raceSeconds).toBeLessThanOrEqual(PACING_SECONDS.max);

    // A complete Speaking Order: slots 1 to 7, every person exactly once.
    await expect(page.locator("#result-mode")).toContainText(`${mode.emoji} ${mode.name}`);
    await expect(page.locator("#result-list li")).toHaveCount(7);
    expect(await page.locator("#result-list .rank").allInnerTexts()).toEqual(["1", "2", "3", "4", "5", "6", "7"]);
    const order = await page.locator("#result-list .nm").allInnerTexts();
    expect([...order].sort()).toEqual([...TEAM].sort());

    // The result repeats the rule, spelled out when it is the unusual one.
    await expect(page.locator("#result-polarity")).toHaveText(firstOut ? "⚠️ 먼저 탈락 = 먼저 발언" : "🏁 먼저 골인 = 먼저 발언");
    await expect(page.locator("#result-rule")).toHaveText(firstOut ? "먼저 탈락한 순서대로 1번부터 발언하고, 최후 생존자가 마지막에 발언합니다." : "");

    // What the live HUD showed: everyone throughout, and placements in the order of the result.
    const { hudSamples: samples, ruleBadges } = await watched(page);
    // The rule was on screen for the whole Scrum Race, not only at the start.
    expect(new Set(ruleBadges)).toEqual(new Set([firstOut ? "⚠️ 먼저 탈락 = 먼저 발언" : "🏁 먼저 골인 = 먼저 발언"]));
    expect(samples.length).toBeGreaterThan(60);
    const placedInOrder: string[] = [];
    for (const sample of samples) {
      expect(sample.rows.map((row) => row.name).sort()).toEqual([...TEAM].sort());
      for (const row of sample.rows) {
        expect(row.percent).toBeGreaterThanOrEqual(0);
        expect(row.percent).toBeLessThanOrEqual(100);
        if (row.placed && !placedInOrder.includes(row.name)) placedInOrder.push(row.name);
      }
    }
    expect(placedInOrder).toEqual(order.slice(0, placedInOrder.length));
    expect(placedInOrder.length).toBeGreaterThanOrEqual(5);

    if (MATTER_MODES.includes(mode.id)) {
      // Real gravity in the browser, as far as the HUD shows it: a ball only ever goes down the
      // course, and never sits motionless. One that left the course would stop advancing and
      // miss the pacing window above; the headless suites check positions directly.
      const deepest = new Map<string, number>();
      const movedAt = new Map<string, { percent: number; at: number }>();
      for (const sample of samples) {
        for (const row of sample.rows) {
          if (row.placed) continue;
          const low = Math.max(deepest.get(row.name) ?? 0, row.percent);
          deepest.set(row.name, low);
          expect(low - row.percent, `${row.name} bounced back up the course`).toBeLessThanOrEqual(3);
          const last = movedAt.get(row.name);
          if (!last || last.percent !== row.percent) movedAt.set(row.name, { percent: row.percent, at: sample.at });
          // Before its drop a plinko ball waits in the tray at 0%: that is not being stuck.
          else if (row.percent > 0) expect((sample.at - last.at) / 1000, `${row.name} sat motionless at ${row.percent}%`).toBeLessThan(6);
        }
      }
      for (const name of TEAM) expect(deepest.get(name) ?? 0, `${name} never got down the course`).toBeGreaterThan(60);
    }

    // Saved to the shared Run History, exactly as shown.
    await expect(page.locator("#result-msg")).toHaveText("팀 기록에 저장했습니다.");
    expect(arcade.saved).toHaveLength(1);
    expect(arcade.saved[0]).toMatchObject({ gameMode: mode.id, rulePolarity: firstOut ? "first-out" : "first-in", speakingOrder: order });

    // Copied text is for any meeting: a dated heading naming the Game Mode, then the numbered order.
    await page.locator("#copy").click();
    await expect(page.locator("#copy")).toHaveText("✅ 복사했습니다");
    const copied = (await page.evaluate(() => (window as unknown as { copied: string }).copied)).split("\n");
    expect(copied[0]).toMatch(new RegExp(`^🏁 \\d{1,2}/\\d{1,2}\\(.\\) 발언 순서 · ${mode.emoji} ${mode.name}$`));
    expect(copied.slice(1).map((line) => line.replace(/^(\d+)\. \S+ /, "$1. "))).toEqual(order.map((name, i) => `${i + 1}. ${name}`));
    expect(copied.join("\n")).not.toMatch(/스크럼|아침|scrum/i);

    // No reset control on the result either, and "again" lands on a new Game Mode with the run listed.
    expect((await page.locator("#result button").allInnerTexts()).join(" ")).not.toMatch(/초기화|리셋|reset|삭제/i);
    await page.locator("#again").click();
    await expect(page.locator("#lobby")).toBeVisible();
    expect(await page.locator("#mode-card").getAttribute("data-mode")).not.toBe(mode.id);
    const newest = page.locator("#recent li").first();
    await expect(newest).toContainText(`${mode.emoji} ${mode.name}`);
    await expect(newest).toContainText(order.join(" → "));

    expect(arcade.errors).toEqual([]);
  });
}
