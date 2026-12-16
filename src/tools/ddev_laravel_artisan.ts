import { z } from "zod";
import { LARAVEL, MODIFYING, defineTool, laravelOf, projectNameField, textResult } from "../mcp-helpers.js";
import { artisanAccess, assertAccess, assertArtisanAllowed } from "../access-policy.js";
import {
  artisanCommands,
  assertSnapshotCoversDatabase,
  runArtisan,
} from "../laravel-service.js";
import { truncate } from "../text.js";
import { createSafetySnapshot } from "../snapshot-service.js";
import { InputError, assertArtisanCommand, splitArgs } from "../validation.js";

const MAX_OUTPUT = 50_000;

/** Value of --database=<name> or --database <name>, if given. */
export function databaseOption(args: string[]): string | undefined {
  for (let i = 0; i < args.length; i++) {
    if (args[i].startsWith("--database=")) return args[i].slice("--database=".length);
    if (args[i] === "--database") return args[i + 1];
  }
  return undefined;
}

export default defineTool({
  name: "ddev_laravel_artisan",
  description:
    "Run any artisan command in the Laravel app (e.g. 'make:model Post -m', 'cache:clear'). Needs --allow-write. Commands that wipe or reset data (migrate:fresh/rollback/refresh/reset, db:wipe, queue:flush/clear) need --allow-destructive and create a safety snapshot first. Use the full command name.",
  inputSchema: {
    command: z.string().min(1).describe("Artisan command and arguments, without the leading 'php artisan'"),
    skip_snapshot: z.boolean().optional().describe("For destructive commands: do not create a safety snapshot first"),
    project_name: projectNameField,
  },
  access: "write",
  requires: LARAVEL,
  annotations: () => ({ ...MODIFYING, openWorldHint: true }),
  async handler({ command, skip_snapshot }, context) {
    const info = laravelOf(context);
    const args = splitArgs(command);
    if (args.length === 0) throw new InputError("Artisan command is empty");
    assertArtisanCommand(args[0]);
    assertArtisanAllowed(args);
    const required = artisanAccess(args);
    assertAccess(context.accessLevel, required, `artisan ${args[0]}`);

    // Symfony Console accepts abbreviations (e.g. "db:wi" for db:wipe), which
    // would slip past the checks above. Only exact command names run.
    if (!(await artisanCommands(context.project, info)).has(args[0])) {
      throw new InputError(`Unknown artisan command '${args[0]}'. Use the full command name (see 'php artisan list').`);
    }

    let note = "";
    if (required === "destructive" && !skip_snapshot) {
      await assertSnapshotCoversDatabase(context.project, info, databaseOption(args));
      note = `Safety snapshot: ${await createSafetySnapshot(context.project, args[0].replace(/:/g, "-"))}\n\n`;
    }
    const output = await runArtisan(context.project, info, args, { write: true, timeoutMs: 600_000 });
    return textResult(`${note}php artisan ${args.join(" ")}\n\n${truncate(output.trim(), MAX_OUTPUT) || "(no output)"}`);
  },
});
