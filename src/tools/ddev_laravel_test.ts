import { z } from "zod";
import { LARAVEL, MODIFYING, defineTool, laravelOf, projectNameField, textResult } from "../mcp-helpers.js";
import { DdevCommandError } from "../ddev-command.js";
import { runArtisan } from "../laravel-service.js";
import { truncate } from "../text.js";

const MAX_OUTPUT = 30_000;

export default defineTool({
  name: "ddev_laravel_test",
  description:
    "Run the Laravel test suite or a part of it (php artisan test). Tests run project code and may reset the database configured for testing (e.g. RefreshDatabase).",
  inputSchema: {
    filter: z.string().max(300).optional().describe("Only tests matching this pattern (--filter)"),
    testsuite: z
      .string()
      .regex(/^[A-Za-z0-9 _-]{1,64}$/)
      .optional()
      .describe("Only this test suite, e.g. Unit or Feature"),
    stop_on_failure: z.boolean().optional().describe("Stop at the first failure"),
    project_name: projectNameField,
  },
  access: "write",
  requires: LARAVEL,
  annotations: () => ({ ...MODIFYING, openWorldHint: true }),
  async handler({ filter, testsuite, stop_on_failure }, context) {
    const args = ["test"];
    if (filter) args.push(`--filter=${filter}`);
    if (testsuite) args.push(`--testsuite=${testsuite}`);
    if (stop_on_failure) args.push("--stop-on-failure");
    try {
      const output = await runArtisan(context.project, laravelOf(context), args, {
        write: true,
        timeoutMs: 600_000,
        fullOutputOnError: true,
      });
      return textResult(truncate(output.trim(), MAX_OUTPUT, "tail"));
    } catch (error) {
      // Failing tests exit non-zero; keep the end of the report, where the failures are summed up.
      if (error instanceof DdevCommandError) throw new DdevCommandError(truncate(error.message, MAX_OUTPUT, "tail"));
      throw error;
    }
  },
});
