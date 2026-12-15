import { defineConfig } from "@playwright/test";

// Seam 4 (the page in a real browser). The suite itself arrives with the arcade shell and Game Modes.
export default defineConfig({
  testDir: "e2e",
});
