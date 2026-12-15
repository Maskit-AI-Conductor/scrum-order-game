import { expect, test } from "vitest";
import { styleFor } from "../src/shared/member-styling";

test.each([
  ["배호연", "🦁", "#CE2C4F"],
  ["박정현", "🤖", "#F5B83D"],
  ["김시성", "🛠️", "#2BB5A0"],
  ["박지호", "🌏", "#4C7DF0"],
  ["박희정", "🎫", "#9B6BF2"],
  ["권진우", "📣", "#F2814C"],
  ["배중호", "🧭", "#38BDF8"],
])("Team Member %s keeps the established preset %s %s", (name, emoji, color) => {
  expect(styleFor(name)).toEqual({ emoji, color });
});

// Expected values worked out independently: 32-bit FNV-1a over the name's UTF-8 bytes
// (홍길동 → 0xa8ee0479, 김신입 → 0x1dd75a4c, 이게스트 → 0xc20d2e65), emoji slot = hash mod 16,
// colour slot = floor(hash / 16) mod 12. Any device that disagrees restyles the person.
test.each([
  ["홍길동", "🐝", "#5EEAD4"],
  ["김신입", "🦩", "#F0ABFC"],
  ["이게스트", "🐙", "#FDBA74"],
])("%s, who has no preset, is always styled %s %s", (name, emoji, color) => {
  expect(styleFor(name)).toEqual({ emoji, color });
  expect(styleFor(name)).toEqual({ emoji, color });
});

const PRESET_COLORS = ["#CE2C4F", "#F5B83D", "#2BB5A0", "#4C7DF0", "#9B6BF2", "#F2814C", "#38BDF8"];
const PRESET_EMOJIS = ["🦁", "🤖", "🛠️", "🌏", "🎫", "📣", "🧭"];
const newcomers = Array.from({ length: 300 }, (_, i) => `게스트${i}`);

test("fallback styling never reuses a preset Team Member's colour or emoji", () => {
  for (const name of newcomers) {
    const style = styleFor(name);
    expect(PRESET_COLORS).not.toContain(style.color);
    expect(PRESET_EMOJIS).not.toContain(style.emoji);
  }
});

test("different unknown names spread across the fallback palettes", () => {
  const styles = newcomers.map(styleFor);
  expect(new Set(styles.map((s) => s.color)).size).toBeGreaterThanOrEqual(10);
  expect(new Set(styles.map((s) => s.emoji)).size).toBeGreaterThanOrEqual(12);
  expect(new Set(styles.map((s) => s.emoji + s.color)).size).toBeGreaterThanOrEqual(100);
});

test.each(["constructor", "toString", "__proto__", "hasOwnProperty"])(
  "a Guest named %s still gets an emoji and colour",
  (name) => {
    const style = styleFor(name);
    expect(style.emoji).toEqual(expect.any(String));
    expect(style.color).toMatch(/^#[0-9A-F]{6}$/);
  },
);
