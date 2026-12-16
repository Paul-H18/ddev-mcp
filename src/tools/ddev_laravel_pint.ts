import { existsSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { z } from "zod";
import { LARAVEL, MODIFYING, defineTool, laravelOf, projectNameField, textResult } from "../mcp-helpers.js";
import { DdevCommandError } from "../ddev-command.js";
import { runInApp } from "../laravel-service.js";
import { truncate } from "../text.js";
import { resolveInsideProject } from "../project-paths.js";
import { InputError } from "../validation.js";

export default defineTool({
  name: "ddev_laravel_pint",
  description:
    "Format PHP code with Laravel Pint (vendor/bin/pint). With test: true it only reports files that need fixing and changes nothing.",
  inputSchema: {
    paths: z.array(z.string()).max(50).optional().describe("Files or folders relative to the Laravel app (default: all)"),
    test: z.boolean().optional().describe("Only check, do not change files"),
    dirty: z.boolean().optional().describe("Only files with uncommitted Git changes"),
    project_name: projectNameField,
  },
  access: "write",
  requires: LARAVEL,
  annotations: () => MODIFYING,
  async handler({ paths, test, dirty }, context) {
    const info = laravelOf(context);
    if (!existsSync(join(info.root, "vendor", "bin", "pint"))) {
      throw new InputError("Laravel Pint is not installed (composer require --dev laravel/pint)");
    }
    const realRoot = resolveInsideProject(info.root, ".");
    const targets = (paths ?? []).map((p) => {
      const rel = relative(realRoot, resolveInsideProject(info.root, p));
      return rel === "" ? "." : rel.split(sep).join("/");
    });
    const args = ["php", "vendor/bin/pint", "--format=json"];
    if (test) args.push("--test");
    if (dirty) args.push("--dirty");
    if (targets.length) args.push("--", ...targets);
    try {
      const output = await runInApp(context.project, info, args, {
        write: true,
        timeoutMs: 600_000,
        fullOutputOnError: true,
      });
      return textResult(truncate(output.trim(), 30_000) || "Pint found nothing to fix.");
    } catch (error) {
      // --test exits 1 when files need fixing; that is a result, not a failure.
      if (test && error instanceof DdevCommandError) return textResult(truncate(error.message, 30_000));
      throw error;
    }
  },
});
