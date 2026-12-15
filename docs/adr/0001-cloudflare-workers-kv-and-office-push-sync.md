---
status: accepted
---

# Cloudflare Worker + KV, with the office roster pushed in from maskit-data

Scrum Race needs two things a static page cannot give it: a roster of Team Members that follows the office's records (including who is on leave today), and a Run History the whole team shares instead of one per browser. We serve it from a single Cloudflare Worker, `maskit-scrum-race`, on `scrum.maskit.info` (account `365a76a9e5a1c185206d461d496b1841`), with both roster and Run History held in one KV namespace bound as `SCRUM_KV` (id `a81f822c56d84aa9880159b849eb4b0d`).

The Worker never reaches into the office database. Instead, a job on maskit-data runs a read-only `psql` query against `backoffice_admin` every 5 minutes and pushes the result to `POST /api/internal/roster-sync`, authenticated by an `X-Roster-Sync-Secret` header. We chose push over pull because the database is private and maskit-data is already the only sanctioned path out of it: no database credential or network route has to exist at the edge, and the public surface can at worst serve a stale roster.

The payload is zero-PII by contract: each person is `name`, `team`, and `onLeaveToday`, nothing else. The job sends only people who are active, not freelancers, and not bots; the Worker stores only those three fields and drops anything else it is sent.

## Considered Options

- **Worker pulls from the database** (tunnel or connection pooler): rejected. It opens a route from a public edge into a private database for the sake of a game.
- **Stay static, keep history in the browser**: rejected. Run History that differs per laptop is not a shared record, and the roster would stay hand-edited in code.
- **A relational or strongly consistent store**: rejected. One roster document and the latest 100 runs fit comfortably in KV, and losing a run to a rare concurrent write is acceptable for a casual record.

## Consequences

- Leave status can lag by up to 5 minutes, and freezes at its last value if the job stops; readers must treat a roster not synced today as carrying no leave information.
- The sync secret lives only as a Worker secret and on maskit-data. It is never committed.
- Run History writes are unauthenticated by design. It is a casual record, so there is deliberately no way to wipe it from the page.
