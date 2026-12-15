import { LARAVEL, defineTool, laravelOf, projectNameField, textResult } from "../mcp-helpers.js";
import { runArtisan } from "../laravel-service.js";

export default defineTool({
  name: "ddev_laravel_cache_clear",
  description: "Clear all Laravel caches: config, routes, views, events and the app cache (php artisan optimize:clear).",
  inputSchema: {
    project_name: projectNameField,
  },
  access: "write",
  requires: LARAVEL,
  annotations: () => ({ readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false }),
  async handler(_args, context) {
    const output = await runArtisan(context.project, laravelOf(context), ["optimize:clear"], { write: true });
    return textResult(output.trim() || "Caches cleared.");
  },
});
