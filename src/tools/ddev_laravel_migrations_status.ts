import { z } from "zod";
import { LARAVEL, READ_ONLY, defineTool, laravelOf, projectNameField, textResult, withUiData } from "../mcp-helpers.js";
import { runArtisan } from "../laravel-service.js";

export interface MigrationStatus {
  name: string;
  batch: number | null;
  status: "Ran" | "Pending";
}

const ROW = /^\s*(\S+)\s+\.*\s*(?:\[(\d+)\]\s+)?(Ran|Pending)\s*$/;

/** Parse the table of `php artisan migrate:status --no-ansi`. */
export function parseMigrationStatus(output: string): MigrationStatus[] {
  return output.split("\n").flatMap((line) => {
    const match = ROW.exec(line);
    if (!match) return [];
    return [{ name: match[1], batch: match[2] ? Number(match[2]) : null, status: match[3] as "Ran" | "Pending" }];
  });
}

export default defineTool({
  name: "ddev_laravel_migrations_status",
  description: "Status of the Laravel migrations (php artisan migrate:status) as JSON: which ran in which batch, which are pending.",
  inputSchema: {
    pending_only: z.boolean().optional().describe("Only list pending migrations"),
    database: z
      .string()
      .regex(/^[A-Za-z0-9_-]{1,64}$/)
      .optional()
      .describe("Database connection name from config/database.php"),
    project_name: projectNameField,
  },
  access: "read",
  requires: LARAVEL,
  annotations: () => READ_ONLY,
  ui: "table",
  async handler({ pending_only, database }, context) {
    const args = ["migrate:status"];
    if (database) args.push(`--database=${database}`);
    const output = await runArtisan(context.project, laravelOf(context), args);
    const all = parseMigrationStatus(output);
    if (all.length === 0 && !/no migrations found/i.test(output)) {
      return textResult(output.trim());
    }
    const pending = all.filter((m) => m.status === "Pending").length;
    const migrations = pending_only ? all.filter((m) => m.status === "Pending") : all;
    const result = { ran: all.length - pending, pending, migrations };
    return withUiData(textResult(JSON.stringify(result, null, 2)), { kind: "migrations", data: result });
  },
});
