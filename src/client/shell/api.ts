/** The arcade's calls to the Worker BFF. Every failure is a quiet null or false: the meeting goes on. */

import type { RosterSnapshot } from "./lobby";
import type { Run } from "./run-history";

async function getJson<T>(path: string, timeoutMs = 4000): Promise<T | null> {
  try {
    const response = await fetch(path, { signal: AbortSignal.timeout(timeoutMs), headers: { accept: "application/json" } });
    if (!response.ok) return null;
    return (await response.json()) as T;
  } catch {
    return null;
  }
}

export function fetchRoster(): Promise<RosterSnapshot | null> {
  return getJson<RosterSnapshot>("/api/roster");
}

export async function fetchHistory(): Promise<Run[] | null> {
  const body = await getJson<{ runs?: Run[] }>("/api/history");
  return body && Array.isArray(body.runs) ? body.runs : null;
}

export async function saveRun(run: Run): Promise<boolean> {
  try {
    const response = await fetch("/api/history", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(run),
      signal: AbortSignal.timeout(5000),
    });
    return response.ok;
  } catch {
    return false;
  }
}
