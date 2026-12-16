import { z } from "zod";
import { LARAVEL, MODIFYING, defineTool, laravelOf, projectNameField, textResult } from "../mcp-helpers.js";
import { DdevCommandError } from "../ddev-command.js";
import { runLaravelPhp, splitMarked } from "../laravel-service.js";
import { truncate } from "../text.js";
import { TINKER_SCRIPT } from "../laravel-php.js";

const MAX_OUTPUT = 20_000;
/** PsySH notes like "[!] Aliasing 'User' to 'App\Models\User' for this Tinker session." */
const ALIAS_NOTE = /^\[!\] Aliasing .*$/gm;

export default defineTool({
  name: "ddev_laravel_tinker",
  description:
    "Run PHP code in the booted Laravel app, like php artisan tinker (e.g. 'User::count()'). Prints the output and the value of the last expression. Can change data. Needs --allow-write.",
  inputSchema: {
    code: z.string().min(1).max(100_000).describe("PHP code without <?php; short class names like User work"),
    timeout_seconds: z.number().int().min(1).max(300).optional().describe("Time limit (default 30 s, max 300 s)"),
    project_name: projectNameField,
  },
  access: "write",
  requires: LARAVEL,
  // The code can do anything, including network calls.
  annotations: () => ({ ...MODIFYING, openWorldHint: true }),
  async handler({ code, timeout_seconds = 30 }, context) {
    let output: string;
    try {
      output = await runLaravelPhp(context.project, laravelOf(context), TINKER_SCRIPT, [code], {
        write: true,
        prefix: ["timeout", "-s", "KILL", String(timeout_seconds)],
        timeoutMs: (timeout_seconds + 15) * 1000,
      });
    } catch (error) {
      if (error instanceof DdevCommandError && /exit status 137|killed/i.test(error.message)) {
        throw new DdevCommandError(`Code did not finish within ${timeout_seconds} s and was stopped`);
      }
      throw error;
    }
    const { printed, result } = splitMarked(output);
    const text = [printed.replace(ALIAS_NOTE, "").trim(), `=> ${result}`].filter(Boolean).join("\n");
    return textResult(truncate(text, MAX_OUTPUT));
  },
});
