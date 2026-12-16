// Shared by the test file only. global-setup/-teardown are loaded by Jest
// without moduleNameMapper, so they keep their own copy of these values.
import { tmpdir } from "node:os";
import { join } from "node:path";

export interface TestProject {
  name: string;
  path: string;
  database: "mysql" | "postgres";
}

export const STATE_FILE = join(tmpdir(), "ddev-mcp-integration-state.json");

/** The Laravel test project (MariaDB, Telescope, one seeded user). */
export interface LaravelProject {
  name: string;
  path: string;
}

/** A Node test project (see NODE_PROJECTS in global-setup.ts). */
export interface NodeProject {
  name: string;
  path: string;
}
