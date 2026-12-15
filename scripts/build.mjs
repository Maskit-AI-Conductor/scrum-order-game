// Bundles the arcade client into ./public/assets, the directory the Worker serves as static assets.
import { build } from "esbuild";

await build({
  entryPoints: { arcade: "src/client/main.ts" },
  outdir: "public/assets",
  bundle: true,
  format: "esm",
  platform: "browser",
  target: "es2022",
  minify: true,
  sourcemap: true,
  logLevel: "info",
});
