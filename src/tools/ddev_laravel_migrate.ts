import { z } from "zod";
import { LARAVEL, MODIFYING, defineTool, laravelOf, projectNameField, textResult } from "../mcp-helpers.js";
import { assertAccess, type AccessLevel } from "../access-policy.js";
import { assertSnapshotCoversDatabase, runArtisan } from "../laravel-service.js";
import { truncate } from "../text.js";
import { createSafetySnapshot } from "../snapshot-service.js";
import { InputError } from "../validation.js";

const ACTIONS = ["migrate", "rollback", "fresh", "refresh", "reset"] as const;

export default defineTool({
  name: "ddev_laravel_migrate",
  description:
    "Run Laravel migrations. action 'migrate' (default) runs pending migrations and needs --allow-write. 'rollback', 'fresh', 'refresh' and 'reset' undo or rebuild the database: they need --allow-destructive and create a safety snapshot first.",
  inputSchema: {
    action: z.enum(ACTIONS).optional().describe("migrate (default), rollback, fresh, refresh or reset"),
    step: z.number().int().min(1).max(1000).optional().describe("rollback/refresh: number of migration batches to undo"),
    seed: z.boolean().optional().describe("migrate/fresh/refresh: run the seeders afterwards"),
    pretend: z.boolean().optional().describe("migrate/rollback: only show the SQL, change nothing"),
    database: z
      .string()
      .regex(/^[A-Za-z0-9_-]{1,64}$/)
      .optional()
      .describe("Database connection name"),
    skip_snapshot: z.boolean().optional().describe("Destructive actions: do not create a safety snapshot first"),
    project_name: projectNameField,
  },
  access: "write",
  requires: LARAVEL,
  // Migrations and seeders are project code.
  annotations: () => ({ ...MODIFYING, openWorldHint: true }),
  async handler({ action = "migrate", step, seed, pretend, database, skip_snapshot }, context) {
    const info = laravelOf(context);
    if (pretend && action !== "migrate" && action !== "rollback") {
      throw new InputError("pretend works only with migrate and rollback");
    }
    if (seed && !["migrate", "fresh", "refresh"].includes(action)) {
      throw new InputError("seed works only with migrate, fresh and refresh");
    }
    if (step && action !== "rollback" && action !== "refresh") {
      throw new InputError("step works only with rollback and refresh");
    }
    const command = action === "migrate" ? "migrate" : `migrate:${action}`;
    const required: AccessLevel = action === "migrate" || pretend ? "write" : "destructive";
    assertAccess(context.accessLevel, required, `artisan ${command}`);

    const args = [command, "--force"];
    if (step) args.push(`--step=${step}`);
    if (seed) args.push("--seed");
    if (pretend) args.push("--pretend");
    if (database) args.push(`--database=${database}`);

    let note = "";
    if (required === "destructive" && !skip_snapshot) {
      await assertSnapshotCoversDatabase(context.project, info, database);
      note = `Safety snapshot: ${await createSafetySnapshot(context.project, `migrate-${action}`)}\n\n`;
    }
    const output = await runArtisan(context.project, info, args, { write: true, timeoutMs: 600_000 });
    return textResult(`${note}php artisan ${args.join(" ")}\n\n${truncate(output.trim(), 50_000) || "(no output)"}`);
  },
});
