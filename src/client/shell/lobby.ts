/**
 * The lobby: who is listed for today's Scrum Race and who is checked in.
 * Pure state transitions; the DOM lives in app.ts.
 */

import { koreaDate } from "../../shared/korea-time";
import { KNOWN_TEAM_MEMBERS, styleFor } from "../../shared/member-styling";
import type { Racer } from "../engine/contract";

/** What GET /api/roster returns. */
export interface RosterSnapshot {
  members: { name: string; team: string; onLeaveToday: boolean; emoji: string; color: string }[];
  syncedAt: string | null;
}

export interface LobbyPerson extends Racer {
  kind: "member" | "guest";
  /** On leave today: shown with the 🌴 휴가 badge. */
  onLeave: boolean;
  checked: boolean;
}

export interface Lobby {
  readonly people: readonly LobbyPerson[];
}

export const MAX_GUESTS = 4;
export const MIN_RACERS = 2;
export const MAX_GUEST_NAME_LENGTH = 20;

function isUsable(roster: RosterSnapshot | null): roster is RosterSnapshot {
  return (
    roster !== null &&
    Array.isArray(roster.members) &&
    roster.members.length > 0 &&
    roster.members.every((m) => typeof m?.name === "string" && m.name.length > 0)
  );
}

/**
 * The lobby as a visit starts. Without a usable roster it is the seven preset Team Members.
 * Leave flags count only when the roster was synced today in Korea time (Leave Auto-Exclude).
 */
export function createLobby(roster: RosterSnapshot | null, now: Date): Lobby {
  if (!isUsable(roster)) {
    return {
      people: KNOWN_TEAM_MEMBERS.map((name) => ({ name, ...styleFor(name), kind: "member", onLeave: false, checked: true })),
    };
  }
  const syncedToday = roster.syncedAt !== null && koreaDate(new Date(roster.syncedAt)) === koreaDate(now);
  return {
    people: roster.members.map((member) => {
      const onLeave = syncedToday && member.onLeaveToday === true;
      const style = styleFor(member.name);
      return {
        name: member.name,
        emoji: member.emoji || style.emoji,
        color: member.color || style.color,
        kind: "member",
        onLeave,
        checked: !onLeave,
      };
    }),
  };
}

export function toggle(lobby: Lobby, name: string): Lobby {
  return { people: lobby.people.map((p) => (p.name === name ? { ...p, checked: !p.checked } : p)) };
}

export type AddGuestResult =
  | { ok: true; lobby: Lobby }
  | { ok: false; lobby: Lobby; reason: "empty" | "too-long" | "duplicate" | "full" };

export function addGuest(lobby: Lobby, rawName: string): AddGuestResult {
  const name = rawName.trim();
  if (name.length === 0) return { ok: false, lobby, reason: "empty" };
  if ([...name].length > MAX_GUEST_NAME_LENGTH) return { ok: false, lobby, reason: "too-long" };
  if (lobby.people.some((p) => p.name === name)) return { ok: false, lobby, reason: "duplicate" };
  if (lobby.people.filter((p) => p.kind === "guest").length >= MAX_GUESTS) return { ok: false, lobby, reason: "full" };
  const guest: LobbyPerson = { name, ...styleFor(name), kind: "guest", onLeave: false, checked: true };
  return { ok: true, lobby: { people: [...lobby.people, guest] } };
}

export function removeGuest(lobby: Lobby, name: string): Lobby {
  return { people: lobby.people.filter((p) => !(p.kind === "guest" && p.name === name)) };
}

/** The people checked in, as they enter a Scrum Race. */
export function racers(lobby: Lobby): Racer[] {
  return lobby.people.filter((p) => p.checked).map(({ name, emoji, color }) => ({ name, emoji, color }));
}

export function canStart(lobby: Lobby): boolean {
  return racers(lobby).length >= MIN_RACERS;
}
