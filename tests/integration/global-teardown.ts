import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Keep in sync with global-setup.ts.
const STATE_FILE = join(tmpdir(), "ddev-mcp-integration-state.json");
const PROJECT_NAMES = ["ddev-mcp-it-mysql", "ddev-mcp-it-pg", "ddev-mcp-it-laravel"];

/** Delete the test projects (containers and volumes) and their folders. */
export default async function globalTeardown(): Promise<void> {
  for (const name of PROJECT_NAMES) {
    try {
      execFileSync("ddev", ["delete", "-Oy", name], { stdio: "pipe", timeout: 120_000 });
    } catch {
      // Project did not exist.
    }
  }

  if (existsSync(STATE_FILE)) {
    const { baseDir } = JSON.parse(readFileSync(STATE_FILE, "utf8")) as { baseDir: string };
    rmSync(baseDir, { recursive: true, force: true });
    rmSync(STATE_FILE, { force: true });
  }
}
