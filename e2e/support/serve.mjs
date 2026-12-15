// Serves the built arcade (./public) for the browser suite. The API is stubbed in the tests
// themselves, so nothing here answers /api/*: an unstubbed call fails loudly with a 404.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize, resolve } from "node:path";

const ROOT = resolve("public");
const PORT = Number(process.env.E2E_PORT ?? 4173);
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".map": "application/json" };

createServer(async (request, response) => {
  const path = new URL(request.url ?? "/", "http://localhost").pathname;
  const file = join(ROOT, normalize(path === "/" ? "/index.html" : path));
  try {
    if (!file.startsWith(ROOT) || path.startsWith("/api/")) throw new Error("not served");
    const body = await readFile(file);
    response.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream", "cache-control": "no-store" });
    response.end(body);
  } catch {
    response.writeHead(404, { "content-type": "text/plain" });
    response.end("not found");
  }
}).listen(PORT, "127.0.0.1", () => console.log(`arcade served on http://127.0.0.1:${PORT}`));
