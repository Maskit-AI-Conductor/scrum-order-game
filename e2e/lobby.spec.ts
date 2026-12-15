/** Seam 4: the lobby and shell in a real browser, against a stubbed API. */
import { expect, test } from "@playwright/test";
import { GAME_MODES, TEAM, openArcade, person, shownMode } from "./support/arcade";

test.describe("choosing a Game Mode", () => {
  test("offers all seven Game Modes as live chips, with one already chosen", async ({ page }) => {
    const arcade = await openArcade(page);
    const chips = page.locator("#chips .chip");
    await expect(chips).toHaveCount(7);
    for (const mode of GAME_MODES) {
      const chip = page.locator(`#chips .chip[data-mode="${mode.id}"]`);
      await expect(chip).toHaveText(`${mode.emoji} ${mode.name}`);
      await expect(chip).toBeEnabled();
    }
    await expect(page.locator('#chips .chip[aria-pressed="true"]')).toHaveCount(1);
    const shown = await shownMode(page);
    await expect(page.locator(`#chips .chip[data-mode="${shown}"]`)).toHaveAttribute("aria-pressed", "true");
    // The card describes the chosen Game Mode before the start.
    const chosen = GAME_MODES.find((mode) => mode.id === shown)!;
    await expect(page.locator("#mode-name")).toHaveText(chosen.name);
    await expect(page.locator("#mode-emoji")).toHaveText(chosen.emoji);
    await expect(page.locator("#mode-desc")).not.toBeEmpty();
    expect(arcade.errors).toEqual([]);
  });

  for (const mode of GAME_MODES) {
    test(`never opens on ${mode.id} when that was the Game Mode shown last`, async ({ page }) => {
      await openArcade(page, { lastMode: mode.id });
      expect(await shownMode(page)).not.toBe(mode.id);
      expect(GAME_MODES.map((m) => m.id as string)).toContain(await shownMode(page));
    });
  }

  test("rolls a different Game Mode on every new visit", async ({ page }) => {
    await openArcade(page);
    let previous = await shownMode(page);
    const seen = new Set([previous]);
    for (let visit = 0; visit < 12; visit++) {
      await page.reload();
      await expect(page.locator("#roster-note")).not.toHaveText("오피스 명단을 불러오는 중…");
      const now = await shownMode(page);
      expect(now, `visit ${visit}`).not.toBe(previous);
      seen.add(now);
      previous = now;
    }
    // Random, not a fixed alternation between two.
    expect(seen.size).toBeGreaterThan(2);
  });

  test("changes the Game Mode on every reroll", async ({ page }) => {
    await openArcade(page);
    let previous = await shownMode(page);
    for (let press = 0; press < 12; press++) {
      await page.getByRole("button", { name: "🎲 다른 게임" }).click();
      const now = await shownMode(page);
      expect(now, `press ${press}`).not.toBe(previous);
      await expect(page.locator(`#chips .chip[data-mode="${now}"]`)).toHaveAttribute("aria-pressed", "true");
      previous = now;
    }
  });

  test("picks a Game Mode directly from its chip, and says so when its rule is first-out", async ({ page }) => {
    await openArcade(page);
    await page.locator('#chips .chip[data-mode="ice-bumper"]').click();
    await expect(page.locator("#mode-name")).toHaveText("도넛 빙판 서바이벌");
    await expect(page.locator("#mode-polarity")).toHaveText("⚠️ 먼저 탈락 = 먼저 발언");
    await page.locator('#chips .chip[data-mode="plinko-drop"]').click();
    await expect(page.locator("#mode-name")).toHaveText("파칭코 핀 드롭");
    await expect(page.locator("#mode-polarity")).toHaveText("🏁 먼저 골인 = 먼저 발언");
  });
});

test.describe("the roster", () => {
  test("starts a Team Member on leave unchecked with 🌴 휴가, and lets them back in with one tap", async ({ page }) => {
    await openArcade(page, { onLeave: ["박지호"] });
    await expect(person(page, "박지호")).toHaveAttribute("aria-pressed", "false");
    await expect(person(page, "박지호")).toContainText("🌴 휴가");
    await expect(person(page, "배호연")).toHaveAttribute("aria-pressed", "true");
    await expect(person(page, "배호연")).not.toContainText("🌴 휴가");
    await expect(page.locator("#count")).toHaveText("6명 참가");

    await person(page, "박지호").click();
    await expect(person(page, "박지호")).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator("#count")).toHaveText("7명 참가");
  });

  test("ignores leave from a roster that was not synced today", async ({ page }) => {
    await openArcade(page, { onLeave: ["박지호"], syncedAt: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000) });
    await expect(person(page, "박지호")).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator("#count")).toHaveText("7명 참가");
  });

  test("lets anyone be unchecked by hand, and will not start with fewer than two", async ({ page }) => {
    await openArcade(page);
    await expect(page.locator("#start")).toBeEnabled();
    for (const name of TEAM.slice(1)) await person(page, name).click();
    await expect(page.locator("#count")).toHaveText("1명 참가");
    await expect(page.locator("#start")).toBeDisabled();
    await person(page, TEAM[1]).click();
    await expect(page.locator("#start")).toBeEnabled();
  });

  test("adds a Guest, refuses a duplicate name, and removes the Guest again", async ({ page }) => {
    await openArcade(page);
    const name = page.getByLabel("게스트 이름");
    await name.fill("손님A");
    await page.getByRole("button", { name: "+ 게스트 이름 추가" }).click();
    await expect(person(page, "손님A")).toHaveAttribute("aria-pressed", "true");
    await expect(person(page, "손님A")).toContainText("게스트");
    await expect(page.locator("#count")).toHaveText("8명 참가");

    for (const duplicate of ["손님A", "배호연"]) {
      await name.fill(duplicate);
      await name.press("Enter");
      await expect(page.locator("#lobby-msg")).toHaveText("이미 명단에 있는 이름입니다.");
      await expect(page.locator("#roster .person")).toHaveCount(8);
    }

    await page.getByRole("button", { name: "손님A 게스트 삭제" }).click();
    await expect(person(page, "손님A")).toHaveCount(0);
    await expect(page.locator("#count")).toHaveText("7명 참가");
  });

  test("falls back to the seven preset Team Members when the roster cannot be loaded", async ({ page }) => {
    await openArcade(page, { rosterFails: true });
    await expect(page.locator("#roster-note")).toContainText("기본 명단");
    await expect(page.locator("#roster .person")).toHaveCount(7);
    for (const name of TEAM) await expect(person(page, name)).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator("#start")).toBeEnabled();
  });
});

test.describe("Run History", () => {
  test("has no control anywhere that resets or clears the team's record", async ({ page }) => {
    await openArcade(page);
    await expect(page.getByText("팀 기록", { exact: true })).toBeVisible();
    const controls = await page.locator("button, a, input[type=button], input[type=submit], [role=button]").allInnerTexts();
    expect(controls.length).toBeGreaterThan(10);
    for (const label of controls) expect(label).not.toMatch(/초기화|리셋|reset|clear|전체\s*삭제|기록\s*삭제|모두\s*지우/i);
  });
});
