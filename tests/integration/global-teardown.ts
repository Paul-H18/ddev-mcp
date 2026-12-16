import { execFileSync } from "node:child_process";
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Keep in sync with global-setup.ts.
const STATE_FILE = join(tmpdir(), "ddev-mcp-integration-state.json");
const BASE_DIR = join(__dirname, "../../.integration-projects");
const FRESH = Boolean(process.env.CI) || process.env.DDEV_MCP_IT_FRESH === "1";
const PROJECT_NAMES = ["ddev-mcp-it-mysql", "ddev-mcp-it-pg", "ddev-mcp-it-laravel", "ddev-mcp-it-next", "ddev-mcp-it-nuxt"];

/** Stop the test projects and keep them for the next run; in CI delete them with their folders. */
export default async function globalTeardown(): Promise<void> {
  for (const name of PROJECT_NAMES) {
    try {
      execFileSync("ddev", FRESH ? ["delete", "-Oy", name] : ["stop", name], { stdio: "pipe", timeout: 120_000 });
    } catch {
      // Project did not exist.
    }
  }
  rmSync(STATE_FILE, { force: true });
  if (FRESH) rmSync(BASE_DIR, { recursive: true, force: true });
}
