/**
 * Member styling: the emoji and colour a person is recognised by in every Game Mode.
 * Pure and dependency-free so the Worker and the browser bundle share one copy.
 */

export interface MemberStyle {
  emoji: string;
  color: string;
}

const PRESETS: Readonly<Record<string, MemberStyle>> = {
  배호연: { emoji: "🦁", color: "#CE2C4F" },
  박정현: { emoji: "🤖", color: "#F5B83D" },
  김시성: { emoji: "🛠️", color: "#2BB5A0" },
  박지호: { emoji: "🌏", color: "#4C7DF0" },
  박희정: { emoji: "🎫", color: "#9B6BF2" },
  권진우: { emoji: "📣", color: "#F2814C" },
  배중호: { emoji: "🧭", color: "#38BDF8" },
};

/** The seven Team Members a lobby falls back to when no office roster is available, in roster order. */
export const KNOWN_TEAM_MEMBERS: readonly string[] = [
  "배호연", "박희정", "김시성", "박지호", "권진우", "박정현", "배중호",
];

/** Fallback palettes for anyone without a preset. Their order is part of the contract: reordering restyles people. */
const FALLBACK_EMOJIS = [
  "🐯", "🦊", "🐼", "🐨", "🐸", "🐙", "🦄", "🐳",
  "🦉", "🐝", "🦖", "🐧", "🦩", "🐢", "🦀", "🚀",
] as const;

const FALLBACK_COLORS = [
  "#FF8FB1", "#A3E635", "#4ADE80", "#5EEAD4", "#67E8F9", "#93C5FD",
  "#A5B4FC", "#D8B4FE", "#F0ABFC", "#FDA4AF", "#FDBA74", "#FDE68A",
] as const;

const utf8 = new TextEncoder();

/** 32-bit FNV-1a over the UTF-8 bytes of `input`, as an unsigned integer. */
function fnv1a32(input: string): number {
  let hash = 0x811c9dc5;
  for (const byte of utf8.encode(input)) {
    hash ^= byte;
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

export function styleFor(name: string): MemberStyle {
  // Own keys only: a Guest may be called "constructor".
  const preset = Object.hasOwn(PRESETS, name) ? PRESETS[name] : undefined;
  if (preset) return { ...preset };
  const hash = fnv1a32(name);
  const emojiIndex = hash % FALLBACK_EMOJIS.length;
  const colorIndex = Math.floor(hash / FALLBACK_EMOJIS.length) % FALLBACK_COLORS.length;
  return { emoji: FALLBACK_EMOJIS[emojiIndex]!, color: FALLBACK_COLORS[colorIndex]! };
}
