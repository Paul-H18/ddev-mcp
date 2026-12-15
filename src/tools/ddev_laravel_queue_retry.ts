import { z } from "zod";
import { ADDITIVE, LARAVEL, defineTool, laravelOf, projectNameField, textResult } from "../mcp-helpers.js";
import { runArtisan } from "../laravel-service.js";
import { assertJobId } from "../validation.js";

export default defineTool({
  name: "ddev_laravel_queue_retry",
  description: "Push failed Laravel queue jobs back onto the queue (php artisan queue:retry). IDs from ddev_laravel_failed_jobs, or 'all'.",
  inputSchema: {
    ids: z.array(z.string()).min(1).max(100).describe("Failed job IDs (UUIDs), or ['all']"),
    project_name: projectNameField,
  },
  access: "write",
  requires: LARAVEL,
  annotations: () => ADDITIVE,
  async handler({ ids }, context) {
    const output = await runArtisan(context.project, laravelOf(context), ["queue:retry", "--", ...ids.map(assertJobId)], {
      write: true,
    });
    return textResult(output.trim() || "Jobs pushed back onto the queue.");
  },
});
