import { describe, expect, it } from "vitest";
import { MAX_GUESTS, addGuest, canStart, createLobby, racers, removeGuest, toggle, type RosterSnapshot } from "../src/client/shell/lobby";

const NOW = new Date("2026-12-15T01:00:00.000Z"); // 10:00 Korea time, 15 Dec

function roster(overrides: Partial<RosterSnapshot> = {}): RosterSnapshot {
  return {
    syncedAt: "2026-12-15T00:55:00.000Z",
    members: [
      { name: "배호연", team: "경영", onLeaveToday: false, emoji: "🦁", color: "#CE2C4F" },
      { name: "김시성", team: "개발", onLeaveToday: true, emoji: "🛠️", color: "#2BB5A0" },
      { name: "새사람", team: "개발", onLeaveToday: false, emoji: "🐯", color: "#A3E635" },
    ],
    ...overrides,
  };
}

const names = (lobby: ReturnType<typeof createLobby>) => racers(lobby).map((r) => r.name);

describe("lobby roster", () => {
  it("lists Team Members from the roster with their emoji and colour", () => {
    const lobby = createLobby(roster(), NOW);
    expect(lobby.people.map((p) => [p.name, p.emoji, p.color])).toEqual([
      ["배호연", "🦁", "#CE2C4F"], ["김시성", "🛠️", "#2BB5A0"], ["새사람", "🐯", "#A3E635"],
    ]);
  });

  it("starts a Team Member on leave today unchecked and flagged (Leave Auto-Exclude)", () => {
    const lobby = createLobby(roster(), NOW);
    const onLeave = lobby.people.find((p) => p.name === "김시성")!;
    expect(onLeave).toMatchObject({ checked: false, onLeave: true });
    expect(names(lobby)).toEqual(["배호연", "새사람"]);
  });

  it("lets a Team Member on leave be checked back in, keeping the leave flag", () => {
    const lobby = toggle(createLobby(roster(), NOW), "김시성");
    expect(lobby.people.find((p) => p.name === "김시성")).toMatchObject({ checked: true, onLeave: true });
    expect(names(lobby)).toEqual(["배호연", "김시성", "새사람"]);
  });

  it("lets anyone be unchecked by hand", () => {
    expect(names(toggle(createLobby(roster(), NOW), "배호연"))).toEqual(["새사람"]);
  });

  it("ignores leave flags when the roster was not synced today in Korea time", () => {
    // 23:30 on 14 Dec in Korea: yesterday there, although less than 12 hours ago.
    const lobby = createLobby(roster({ syncedAt: "2026-12-14T14:30:00.000Z" }), NOW);
    expect(lobby.people.every((p) => p.checked && !p.onLeave)).toBe(true);
  });

  it("honours leave flags synced earlier today in Korea time, even if that was yesterday in UTC", () => {
    // 00:30 on 15 Dec in Korea is 15:30 on 14 Dec UTC.
    const lobby = createLobby(roster({ syncedAt: "2026-12-14T15:30:00.000Z" }), NOW);
    expect(lobby.people.find((p) => p.name === "김시성")!.checked).toBe(false);
  });

  it("ignores leave flags on a roster that was never synced", () => {
    const lobby = createLobby(roster({ syncedAt: null }), NOW);
    expect(lobby.people.every((p) => p.checked)).toBe(true);
  });

  it("falls back to the seven preset Team Members, all checked, when there is no roster", () => {
    const lobby = createLobby(null, NOW);
    expect(names(lobby)).toEqual(["배호연", "박희정", "김시성", "박지호", "권진우", "박정현", "배중호"]);
    expect(lobby.people[0]).toMatchObject({ emoji: "🦁", color: "#CE2C4F", kind: "member" });
  });

  it("falls back when the roster is empty or malformed", () => {
    expect(createLobby({ syncedAt: null, members: [] }, NOW).people).toHaveLength(7);
    expect(createLobby({ nope: true } as unknown as RosterSnapshot, NOW).people).toHaveLength(7);
  });
});

describe("Guests", () => {
  const base = createLobby(roster(), NOW);

  it("adds a Guest, checked, with an emoji and colour", () => {
    const result = addGuest(base, "  손님  ");
    expect(result.ok).toBe(true);
    const guest = result.lobby.people.at(-1)!;
    expect(guest).toMatchObject({ name: "손님", kind: "guest", checked: true });
    expect(guest.emoji).toBeTruthy();
    expect(guest.color).toMatch(/^#[0-9A-F]{6}$/i);
  });

  it("refuses a Guest whose name duplicates anyone in the lobby, checked or not", () => {
    expect(addGuest(base, "김시성")).toMatchObject({ ok: false, reason: "duplicate" });
    const withGuest = addGuest(base, "손님").lobby;
    expect(addGuest(withGuest, "손님")).toMatchObject({ ok: false, reason: "duplicate" });
    expect(addGuest(withGuest, "손님").lobby).toBe(withGuest);
  });

  it("refuses an empty or overlong name", () => {
    expect(addGuest(base, "   ")).toMatchObject({ ok: false, reason: "empty" });
    expect(addGuest(base, "가".repeat(21))).toMatchObject({ ok: false, reason: "too-long" });
  });

  it(`allows at most ${MAX_GUESTS} Guests`, () => {
    let lobby = base;
    for (const name of ["손님1", "손님2", "손님3", "손님4"]) lobby = addGuest(lobby, name).lobby;
    expect(MAX_GUESTS).toBe(4);
    expect(addGuest(lobby, "손님5")).toMatchObject({ ok: false, reason: "full" });
  });

  it("removes a Guest but never a Team Member", () => {
    const withGuest = addGuest(base, "손님").lobby;
    expect(removeGuest(withGuest, "손님").people.map((p) => p.name)).not.toContain("손님");
    expect(removeGuest(withGuest, "배호연").people.map((p) => p.name)).toContain("배호연");
  });
});

describe("starting", () => {
  it("needs at least two people checked", () => {
    const lobby = createLobby(roster(), NOW); // 배호연 and 새사람 checked
    expect(canStart(lobby)).toBe(true);
    expect(canStart(toggle(lobby, "새사람"))).toBe(false);
    expect(canStart(toggle(toggle(lobby, "새사람"), "김시성"))).toBe(true);
  });
});
