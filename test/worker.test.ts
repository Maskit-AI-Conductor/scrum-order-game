import { expect, test } from "vitest";
import { startWorker, SYNC_SECRET } from "./support/worker-harness";

test("GET /api/health answers ok", async () => {
  const worker = startWorker();
  const response = await worker.get("/api/health");
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ ok: true });
});

const KNOWN_SEVEN = [
  { name: "배호연", team: "", onLeaveToday: false, emoji: "🦁", color: "#CE2C4F" },
  { name: "박희정", team: "", onLeaveToday: false, emoji: "🎫", color: "#9B6BF2" },
  { name: "김시성", team: "", onLeaveToday: false, emoji: "🛠️", color: "#2BB5A0" },
  { name: "박지호", team: "", onLeaveToday: false, emoji: "🌏", color: "#4C7DF0" },
  { name: "권진우", team: "", onLeaveToday: false, emoji: "📣", color: "#F2814C" },
  { name: "박정현", team: "", onLeaveToday: false, emoji: "🤖", color: "#F5B83D" },
  { name: "배중호", team: "", onLeaveToday: false, emoji: "🧭", color: "#38BDF8" },
];

test("before any sync, the roster falls back to the seven known Team Members, none on leave", async () => {
  const worker = startWorker();
  const response = await worker.get("/api/roster");
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ members: KNOWN_SEVEN, syncedAt: null });
});

test("a roster pushed with the sync secret is read back styled, with its sync time", async () => {
  const worker = startWorker({ now: "2026-12-15T01:00:00.000Z" });

  const synced = await worker.sync([
    { name: "배호연", team: "경영", onLeaveToday: false },
    { name: "김시성", team: "개발", onLeaveToday: true },
    { name: "김신입", team: "개발", onLeaveToday: false },
  ]);
  expect(synced.status).toBe(200);

  expect(await (await worker.get("/api/roster")).json()).toEqual({
    members: [
      { name: "배호연", team: "경영", onLeaveToday: false, emoji: "🦁", color: "#CE2C4F" },
      { name: "김시성", team: "개발", onLeaveToday: true, emoji: "🛠️", color: "#2BB5A0" },
      // FNV-1a("김신입") = 0x1dd75a4c → emoji slot 12, colour slot 8 of the fallback palettes
      { name: "김신입", team: "개발", onLeaveToday: false, emoji: "🦩", color: "#F0ABFC" },
    ],
    syncedAt: "2026-12-15T01:00:00.000Z",
  });
});

const OFFICE_ROSTER = [
  { name: "배호연", team: "경영", onLeaveToday: false },
  { name: "박지호", team: "개발", onLeaveToday: true },
];
const INTRUDER_ROSTER = [
  { name: "침입자", team: "외부", onLeaveToday: false },
  { name: "공범", team: "외부", onLeaveToday: false },
];

test.each([
  ["no secret header", {}],
  ["a wrong secret", { "X-Roster-Sync-Secret": "not-the-secret" }],
  ["a secret that only shares a prefix", { "X-Roster-Sync-Secret": SYNC_SECRET.slice(0, -1) }],
  ["the secret with extra characters", { "X-Roster-Sync-Secret": `${SYNC_SECRET}x` }],
  ["an empty secret", { "X-Roster-Sync-Secret": "" }],
])("a roster sync with %s is rejected and the roster is unchanged", async (_label, headers) => {
  const worker = startWorker();
  await worker.sync(OFFICE_ROSTER);
  const before = await (await worker.get("/api/roster")).json();

  const response = await worker.send("POST", "/api/internal/roster-sync", INTRUDER_ROSTER, headers);

  expect(response.status).toBe(401);
  expect(await (await worker.get("/api/roster")).json()).toEqual(before);
});

test.each([
  ["unset", undefined],
  ["empty", ""],
])("when the Worker's sync secret is %s, every roster sync is rejected", async (_label, secret) => {
  const worker = startWorker({ secret });
  const response = await worker.send("POST", "/api/internal/roster-sync", INTRUDER_ROSTER, {
    "X-Roster-Sync-Secret": secret ?? "undefined",
  });
  expect(response.status).toBe(401);
  expect(await (await worker.get("/api/roster")).json()).toMatchObject({ syncedAt: null });
});

test("a rejected roster sync does not echo the secret", async () => {
  const worker = startWorker();
  const response = await worker.send("POST", "/api/internal/roster-sync", INTRUDER_ROSTER, {
    "X-Roster-Sync-Secret": "not-the-secret",
  });
  expect(await response.text()).not.toContain(SYNC_SECRET);
});

test("extra fields in a sync payload are never stored or returned", async () => {
  const worker = startWorker();

  const synced = await worker.sync([
    {
      name: "배호연",
      team: "경영",
      onLeaveToday: false,
      email: "ceo@example.com",
      phone: "010-0000-0000",
      leaveReason: "병가",
      emoji: "💀",
      color: "#000000",
    },
    { name: "박지호", team: "개발", onLeaveToday: true, employeeId: 42 },
  ]);
  expect(synced.status).toBe(200);
  expect(await synced.text()).not.toMatch(/example\.com|010-0000|병가|employeeId/);

  expect(await (await worker.get("/api/roster")).json()).toMatchObject({
    members: [
      { name: "배호연", team: "경영", onLeaveToday: false, emoji: "🦁", color: "#CE2C4F" },
      { name: "박지호", team: "개발", onLeaveToday: true, emoji: "🌏", color: "#4C7DF0" },
    ],
  });
  const roster = (await (await worker.get("/api/roster")).json()) as { members: object[] };
  for (const member of roster.members) {
    expect(Object.keys(member).sort()).toEqual(["color", "emoji", "name", "onLeaveToday", "team"]);
  }
});

test.each<[string, unknown]>([
  ["a body that is not JSON", "{not json"],
  ["an empty list", []],
  ["an object instead of a list", { members: OFFICE_ROSTER }],
  ["null", null],
  ["an entry that is not an object", ["배호연"]],
  ["a null entry", [null]],
  ["an entry without a name", [{ team: "개발", onLeaveToday: false }]],
  ["a blank name", [{ name: "   ", team: "개발", onLeaveToday: false }]],
  ["a name that is not text", [{ name: 7, team: "개발", onLeaveToday: false }]],
  ["a name longer than 40 characters", [{ name: "가".repeat(41), team: "개발", onLeaveToday: false }]],
  ["an entry without a team", [{ name: "배호연", onLeaveToday: false }]],
  ["a team longer than 40 characters", [{ name: "배호연", team: "가".repeat(41), onLeaveToday: false }]],
  ["a leave flag that is not a boolean", [{ name: "배호연", team: "경영", onLeaveToday: "false" }]],
  ["an entry without a leave flag", [{ name: "배호연", team: "경영" }]],
  ["the same name twice", [...OFFICE_ROSTER, { name: "배호연", team: "개발", onLeaveToday: false }]],
  [
    "one bad entry among good ones",
    [...OFFICE_ROSTER, { name: "김시성", team: "개발", onLeaveToday: 1 }],
  ],
  [
    "more than 200 people",
    Array.from({ length: 201 }, (_, i) => ({ name: `사람${i}`, team: "개발", onLeaveToday: false })),
  ],
])("a sync payload with %s is rejected and the previous roster kept", async (_label, payload) => {
  const worker = startWorker();
  await worker.sync(OFFICE_ROSTER);
  const before = await (await worker.get("/api/roster")).json();

  const response = await worker.sync(payload);

  expect(response.status).toBe(400);
  expect(await (await worker.get("/api/roster")).json()).toEqual(before);
});

test("names and teams are stored trimmed", async () => {
  const worker = startWorker();
  await worker.sync([
    { name: " 배호연 ", team: " 경영 ", onLeaveToday: false },
    { name: "박지호", team: "", onLeaveToday: false },
  ]);
  expect(await (await worker.get("/api/roster")).json()).toMatchObject({
    members: [
      { name: "배호연", team: "경영", emoji: "🦁" },
      { name: "박지호", team: "" },
    ],
  });
});

const leaveFlags = async (worker: ReturnType<typeof startWorker>) =>
  ((await (await worker.get("/api/roster")).json()) as { members: { onLeaveToday: boolean }[] }).members.map(
    (member) => member.onLeaveToday,
  );

test("leave flags are served while the roster was synced today, Korea time", async () => {
  // 00:30 KST on 15 Dec is still 14 Dec in UTC.
  const worker = startWorker({ now: "2026-12-14T15:30:00.000Z" });
  await worker.sync(OFFICE_ROSTER);

  worker.setNow("2026-12-15T14:59:59.000Z"); // 23:59:59 KST, same Korean day
  expect(await leaveFlags(worker)).toEqual([false, true]);
});

test("leave flags are ignored once the roster's last sync is no longer today, Korea time", async () => {
  // 23:50 KST on 15 Dec.
  const worker = startWorker({ now: "2026-12-15T14:50:00.000Z" });
  await worker.sync(OFFICE_ROSTER);

  worker.setNow("2026-12-15T15:00:00.000Z"); // 00:00 KST on 16 Dec, though still 15 Dec in UTC
  expect(await leaveFlags(worker)).toEqual([false, false]);

  const roster = (await (await worker.get("/api/roster")).json()) as { syncedAt: string; members: unknown[] };
  expect(roster.syncedAt).toBe("2026-12-15T14:50:00.000Z");
  expect(roster.members).toHaveLength(2);
});

test("a fresh sync after a stale day brings leave flags back", async () => {
  const worker = startWorker({ now: "2026-12-14T01:00:00.000Z" });
  await worker.sync(OFFICE_ROSTER);
  worker.setNow("2026-12-15T01:00:00.000Z");
  expect(await leaveFlags(worker)).toEqual([false, false]);

  await worker.sync(OFFICE_ROSTER);
  expect(await leaveFlags(worker)).toEqual([false, true]);
});

const scrumRace = (overrides: Record<string, unknown> = {}) => ({
  at: "2026-12-15T00:30:00.000Z",
  gameMode: "marble-pinball",
  rulePolarity: "first-in",
  speakingOrder: ["배호연", "박지호", "김시성"],
  ...overrides,
});
const history = async (worker: ReturnType<typeof startWorker>) =>
  ((await (await worker.get("/api/history")).json()) as { runs: Record<string, unknown>[] }).runs;

test("Run History starts empty", async () => {
  const worker = startWorker();
  const response = await worker.get("/api/history");
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ runs: [] });
});

test("finished Scrum Races are appended to Run History and read back newest first", async () => {
  const worker = startWorker();

  const first = await worker.send("POST", "/api/history", scrumRace());
  expect(first.status).toBe(201);
  await worker.send(
    "POST",
    "/api/history",
    scrumRace({
      at: "2026-12-16T00:30:00.000Z",
      gameMode: "ice-bumper",
      rulePolarity: "first-out",
      speakingOrder: ["김시성", "배호연"],
    }),
  );

  expect(await history(worker)).toEqual([
    {
      at: "2026-12-16T00:30:00.000Z",
      gameMode: "ice-bumper",
      rulePolarity: "first-out",
      speakingOrder: ["김시성", "배호연"],
    },
    {
      at: "2026-12-15T00:30:00.000Z",
      gameMode: "marble-pinball",
      rulePolarity: "first-in",
      speakingOrder: ["배호연", "박지호", "김시성"],
    },
  ]);
});

test("Run History keeps only the latest 100 Scrum Races", async () => {
  const worker = startWorker();
  for (let i = 1; i <= 103; i++) {
    await worker.send("POST", "/api/history", scrumRace({ speakingOrder: [`주자${i}`, "배호연"] }));
  }

  const runs = await history(worker);
  expect(runs).toHaveLength(100);
  expect(runs[0]!.speakingOrder).toEqual(["주자103", "배호연"]);
  expect(runs[99]!.speakingOrder).toEqual(["주자4", "배호연"]);
});

test.each<[string, unknown]>([
  ["a body that is not JSON", "{not json"],
  ["a list instead of one Scrum Race", [scrumRace()]],
  ["null", null],
  ["an unknown Game Mode", scrumRace({ gameMode: "tetris" })],
  ["no Game Mode", scrumRace({ gameMode: undefined })],
  ["an unknown Rule Polarity", scrumRace({ rulePolarity: "last-in" })],
  ["no Rule Polarity", scrumRace({ rulePolarity: undefined })],
  ["no time", scrumRace({ at: undefined })],
  ["a time that is not a date", scrumRace({ at: "yesterday-ish" })],
  ["a time that is not text", scrumRace({ at: 1765758600000 })],
  ["a time without a time zone", scrumRace({ at: "2026-12-15T09:30:00" })],
  ["no Speaking Order", scrumRace({ speakingOrder: undefined })],
  ["a Speaking Order that is not a list", scrumRace({ speakingOrder: "배호연,박지호" })],
  ["only one person", scrumRace({ speakingOrder: ["배호연"] })],
  ["the same person twice", scrumRace({ speakingOrder: ["배호연", "박지호", "배호연"] })],
  ["the same person twice apart from spacing", scrumRace({ speakingOrder: ["배호연", " 배호연 "] })],
  ["a blank name", scrumRace({ speakingOrder: ["배호연", "  "] })],
  ["a name that is not text", scrumRace({ speakingOrder: ["배호연", 7] })],
  ["a name longer than 40 characters", scrumRace({ speakingOrder: ["배호연", "가".repeat(41)] })],
  [
    "more than 30 people",
    scrumRace({ speakingOrder: Array.from({ length: 31 }, (_, i) => `주자${i}`) }),
  ],
])("a Scrum Race with %s is rejected and Run History is unchanged", async (_label, body) => {
  const worker = startWorker();
  await worker.send("POST", "/api/history", scrumRace());
  const before = await history(worker);

  const response = await worker.send("POST", "/api/history", body);

  expect(response.status).toBe(400);
  expect(await history(worker)).toEqual(before);
});

test.each([
  "marble-pinball",
  "duck-derby",
  "ghost-ladder",
  "track-sprint",
  "plinko-drop",
  "balloon-ascent",
  "ice-bumper",
])("Run History accepts a Scrum Race played as Game Mode %s", async (gameMode) => {
  const worker = startWorker();
  const response = await worker.send("POST", "/api/history", scrumRace({ gameMode }));
  expect(response.status).toBe(201);
  expect((await history(worker))[0]).toMatchObject({ gameMode });
});

test("Run History stores a Scrum Race's four fields only, with names trimmed and the time normalised", async () => {
  const worker = startWorker();
  await worker.send(
    "POST",
    "/api/history",
    scrumRace({
      at: "2026-12-15T09:30:00+09:00",
      speakingOrder: [" 배호연 ", "박지호"],
      note: "<script>alert(1)</script>",
      seed: 1234,
    }),
  );
  expect(await history(worker)).toEqual([
    {
      at: "2026-12-15T00:30:00.000Z",
      gameMode: "marble-pinball",
      rulePolarity: "first-in",
      speakingOrder: ["배호연", "박지호"],
    },
  ]);
});

test.each(["DELETE", "PUT", "PATCH"])("%s cannot clear or rewrite Run History", async (method) => {
  const worker = startWorker();
  await worker.send("POST", "/api/history", scrumRace());
  const before = await history(worker);

  for (const path of ["/api/history", "/api/history/0", "/api/history/clear", "/api/history/reset"]) {
    const response = await worker.send(method, path, method === "DELETE" ? undefined : []);
    expect([404, 405]).toContain(response.status);
  }
  const onCollection = await worker.send(method, "/api/history");
  expect(onCollection.status).toBe(405);
  expect(onCollection.headers.get("allow")).toBe("GET, POST");

  expect(await history(worker)).toEqual(before);
});

test.each([
  ["POST", "/api/roster"],
  ["DELETE", "/api/roster"],
  ["GET", "/api/internal/roster-sync"],
  ["DELETE", "/api/internal/roster-sync"],
  ["POST", "/api/health"],
])("%s %s is not allowed and changes nothing", async (method, path) => {
  const worker = startWorker();
  await worker.sync(OFFICE_ROSTER);
  const before = await (await worker.get("/api/roster")).json();

  const response = await worker.send(method, path, undefined, { "X-Roster-Sync-Secret": SYNC_SECRET });

  expect(response.status).toBe(405);
  expect(await (await worker.get("/api/roster")).json()).toEqual(before);
});

test("an unknown API path answers 404 as JSON instead of falling through to the arcade page", async () => {
  const worker = startWorker();
  const response = await worker.get("/api/nope");
  expect(response.status).toBe(404);
  expect(response.headers.get("content-type")).toContain("application/json");
});

test("anything outside /api is served from the arcade's static assets", async () => {
  const worker = startWorker();
  const response = await worker.get("/");
  expect(response.status).toBe(200);
  expect(await response.text()).toContain("<title>arcade</title>");
});

test("API responses are never cached", async () => {
  const worker = startWorker();
  for (const path of ["/api/roster", "/api/history"]) {
    expect((await worker.get(path)).headers.get("cache-control")).toBe("no-store");
  }
});
