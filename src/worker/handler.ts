/**
 * Worker BFF: HTTP in, KV behind it (ADR-0001).
 * `createHandler` is the seam: everything the Worker does is observable as a Response.
 */

import { GAME_MODE_IDS, RULE_POLARITIES, type GameModeId, type RulePolarity } from "../shared/game-modes";
import { KNOWN_TEAM_MEMBERS, styleFor } from "../shared/member-styling";

/** The slice of a KV namespace the Worker uses. Cloudflare's KVNamespace satisfies it. */
export interface KvStore {
  get(key: string): Promise<string | null>;
  put(key: string, value: string): Promise<void>;
}

export interface Env {
  SCRUM_KV: KvStore;
  /** Static assets of the arcade build. */
  ASSETS: { fetch(request: Request): Promise<Response> };
  /** Worker secret shared with the maskit-data roster job. Never committed. */
  ROSTER_SYNC_SECRET?: string | undefined;
}

export interface HandlerDeps {
  now(): Date;
}

export type Handler = (request: Request, env: Env) => Promise<Response>;

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers },
  });
}

/** What the office sends and the Worker keeps per Team Member: zero-PII by contract (ADR-0001). */
interface RosterEntry {
  name: string;
  team: string;
  onLeaveToday: boolean;
}

function styled(entry: RosterEntry) {
  return { ...entry, ...styleFor(entry.name) };
}

interface StoredRoster {
  members: RosterEntry[];
  syncedAt: string;
}

const ROSTER_KEY = "roster";

async function loadRoster(env: Env): Promise<StoredRoster | null> {
  const raw = await env.SCRUM_KV.get(ROSTER_KEY);
  return raw === null ? null : (JSON.parse(raw) as StoredRoster);
}

const KST_OFFSET_MS = 9 * 60 * 60 * 1000;

/** The calendar date in Korea (UTC+9, no daylight saving) at `instant`, as YYYY-MM-DD. */
function koreaDate(instant: Date): string {
  return new Date(instant.getTime() + KST_OFFSET_MS).toISOString().slice(0, 10);
}

async function readRoster(env: Env, deps: HandlerDeps): Promise<Response> {
  const roster = await loadRoster(env);
  if (roster === null) {
    const members = KNOWN_TEAM_MEMBERS.map((name) => styled({ name, team: "", onLeaveToday: false }));
    return json({ members, syncedAt: null });
  }
  // The job may have stopped: a roster not synced today carries no leave information (ADR-0001).
  const syncedToday = koreaDate(new Date(roster.syncedAt)) === koreaDate(deps.now());
  const members = roster.members.map((member) =>
    styled(syncedToday ? member : { ...member, onLeaveToday: false }),
  );
  return json({ members, syncedAt: roster.syncedAt });
}

const INVALID = Symbol("invalid JSON");

async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    return INVALID;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const MAX_NAME_LENGTH = 40;
const MAX_TEAM_LENGTH = 40;
const MAX_ROSTER_SIZE = 200;

/** Trimmed text of 0..max characters, or null when `value` is not such text. */
function boundedText(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  return [...text].length <= max ? text : null;
}

/**
 * The whole payload is accepted or none of it: one bad entry rejects the sync, so a broken job
 * can never half-replace the roster. Only the three contract fields are read, so anything else
 * the office sends is dropped here and never reaches KV.
 */
function parseRosterPayload(payload: unknown): RosterEntry[] | null {
  if (!Array.isArray(payload) || payload.length === 0 || payload.length > MAX_ROSTER_SIZE) return null;
  const members: RosterEntry[] = [];
  const seen = new Set<string>();
  for (const item of payload) {
    if (!isRecord(item)) return null;
    const name = boundedText(item.name, MAX_NAME_LENGTH);
    const team = boundedText(item.team, MAX_TEAM_LENGTH);
    if (!name || team === null || typeof item.onLeaveToday !== "boolean") return null;
    if (seen.has(name)) return null;
    seen.add(name);
    members.push({ name, team, onLeaveToday: item.onLeaveToday });
  }
  return members;
}

const SYNC_SECRET_HEADER = "X-Roster-Sync-Secret";

/**
 * Compares two secrets without leaking, through timing, where they first differ or how long the
 * expected one is: both are hashed to fixed-length digests, which are then compared in full.
 */
async function secretsMatch(offered: string, expected: string): Promise<boolean> {
  const encoder = new TextEncoder();
  const [a, b] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(offered)),
    crypto.subtle.digest("SHA-256", encoder.encode(expected)),
  ]);
  const left = new Uint8Array(a);
  const right = new Uint8Array(b);
  let difference = 0;
  for (let i = 0; i < left.length; i++) difference |= left[i]! ^ right[i]!;
  return difference === 0;
}

async function isAuthorisedSync(request: Request, env: Env): Promise<boolean> {
  const expected = env.ROSTER_SYNC_SECRET;
  // An unconfigured Worker must fail closed, never accept an empty secret.
  if (!expected) return false;
  const offered = request.headers.get(SYNC_SECRET_HEADER);
  if (offered === null) return false;
  return secretsMatch(offered, expected);
}

async function syncRoster(request: Request, env: Env, deps: HandlerDeps): Promise<Response> {
  if (!(await isAuthorisedSync(request, env))) return json({ error: "unauthorised" }, 401);
  const members = parseRosterPayload(await readJson(request));
  if (members === null) return json({ error: "invalid roster" }, 400);
  const roster: StoredRoster = { members, syncedAt: deps.now().toISOString() };
  await env.SCRUM_KV.put(ROSTER_KEY, JSON.stringify(roster));
  return json({ ok: true, count: members.length, syncedAt: roster.syncedAt });
}

/** One finished Scrum Race as Run History keeps it. */
interface Run {
  at: string;
  gameMode: GameModeId;
  rulePolarity: RulePolarity;
  /** Names in speaking sequence: Rule Polarity is already applied by the Game Mode. */
  speakingOrder: string[];
}

const HISTORY_KEY = "history";
const MAX_HISTORY = 100;
/** 7 Team Members plus 4 Guests today, with room for the team to grow. */
const MAX_SPEAKERS = 30;
/** An ISO 8601 instant with an explicit zone, so a time is never guessed to be UTC or local. */
const ISO_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;

function oneOf<T extends string>(allowed: readonly T[], value: unknown): T | null {
  return allowed.find((candidate) => candidate === value) ?? null;
}

/** Run History writes are unauthenticated by design, so everything stored is validated and bounded. */
function parseRun(payload: unknown): Run | null {
  if (!isRecord(payload)) return null;
  const gameMode = oneOf(GAME_MODE_IDS, payload.gameMode);
  const rulePolarity = oneOf(RULE_POLARITIES, payload.rulePolarity);
  if (gameMode === null || rulePolarity === null) return null;

  if (typeof payload.at !== "string" || !ISO_TIMESTAMP.test(payload.at)) return null;
  const at = new Date(payload.at);
  if (Number.isNaN(at.getTime())) return null;

  const names = payload.speakingOrder;
  if (!Array.isArray(names) || names.length < 2 || names.length > MAX_SPEAKERS) return null;
  const speakingOrder: string[] = [];
  for (const item of names) {
    const name = boundedText(item, MAX_NAME_LENGTH);
    if (!name || speakingOrder.includes(name)) return null;
    speakingOrder.push(name);
  }
  return { at: at.toISOString(), gameMode, rulePolarity, speakingOrder };
}

/** Run History, newest first. */
async function loadHistory(env: Env): Promise<Run[]> {
  const raw = await env.SCRUM_KV.get(HISTORY_KEY);
  return raw === null ? [] : (JSON.parse(raw) as Run[]);
}

async function readHistory(env: Env): Promise<Response> {
  return json({ runs: await loadHistory(env) });
}

async function appendHistory(request: Request, env: Env): Promise<Response> {
  const run = parseRun(await readJson(request));
  if (run === null) return json({ error: "invalid Scrum Race" }, 400);
  // Read-modify-write on one KV value: concurrent appends are last-write-wins (ADR-0001).
  const runs = [run, ...(await loadHistory(env))].slice(0, MAX_HISTORY);
  await env.SCRUM_KV.put(HISTORY_KEY, JSON.stringify(runs));
  return json({ ok: true, run }, 201);
}

type Route = (request: Request, env: Env, deps: HandlerDeps) => Promise<Response>;

/**
 * Every API route, by path then method. There is deliberately no route that deletes or clears
 * Run History: adding one is a product decision (see the spec), not a convenience.
 */
const ROUTES: Readonly<Record<string, Readonly<Record<string, Route>>>> = {
  "/api/health": { GET: async () => json({ ok: true }) },
  "/api/roster": { GET: (_request, env, deps) => readRoster(env, deps) },
  "/api/internal/roster-sync": { POST: syncRoster },
  "/api/history": {
    GET: (_request, env) => readHistory(env),
    POST: (request, env) => appendHistory(request, env),
  },
};

export function createHandler(deps: HandlerDeps): Handler {
  return async (request, env) => {
    const { pathname } = new URL(request.url);
    if (pathname !== "/api" && !pathname.startsWith("/api/")) return env.ASSETS.fetch(request);

    const methods = Object.hasOwn(ROUTES, pathname) ? ROUTES[pathname] : undefined;
    if (!methods) return json({ error: "not found" }, 404);
    const route = Object.hasOwn(methods, request.method) ? methods[request.method] : undefined;
    if (!route) return json({ error: "method not allowed" }, 405, { allow: Object.keys(methods).join(", ") });
    return route(request, env, deps);
  };
}
