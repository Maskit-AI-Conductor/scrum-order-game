import { createHandler, type Env } from "../../src/worker/handler";

/** The secret the test Worker is configured with. Not a real credential. */
export const SYNC_SECRET = "test-only-sync-secret";

/** In-memory stand-in for the SCRUM_KV namespace: the system boundary the Worker stores behind. */
function memoryKv(): Env["SCRUM_KV"] {
  const values = new Map<string, string>();
  return {
    get: async (key) => values.get(key) ?? null,
    put: async (key, value) => {
      values.set(key, value);
    },
  };
}

export interface Harness {
  /** Move the Worker's clock. */
  setNow(iso: string): void;
  get(path: string): Promise<Response>;
  send(method: string, path: string, body?: unknown, headers?: Record<string, string>): Promise<Response>;
  /** POST a roster sync with the correct secret. */
  sync(body: unknown): Promise<Response>;
}

export function startWorker(options: { secret?: string | undefined; now?: string } = {}): Harness {
  const env: Env = {
    SCRUM_KV: memoryKv(),
    ASSETS: { fetch: async () => new Response("<!doctype html><title>arcade</title>", { status: 200 }) },
    ROSTER_SYNC_SECRET: "secret" in options ? options.secret : SYNC_SECRET,
  };
  let now = new Date(options.now ?? "2026-12-15T01:00:00.000Z");
  const handle = createHandler({ now: () => now });

  const send: Harness["send"] = (method, path, body, headers = {}) => {
    const init: RequestInit = { method, headers: { ...headers } };
    if (body !== undefined) {
      init.body = typeof body === "string" ? body : JSON.stringify(body);
      (init.headers as Record<string, string>)["content-type"] = "application/json";
    }
    return handle(new Request(`https://scrum.maskit.info${path}`, init), env);
  };

  return {
    setNow: (iso) => {
      now = new Date(iso);
    },
    get: (path) => send("GET", path),
    send,
    sync: (body) => send("POST", "/api/internal/roster-sync", body, { "X-Roster-Sync-Secret": SYNC_SECRET }),
  };
}
