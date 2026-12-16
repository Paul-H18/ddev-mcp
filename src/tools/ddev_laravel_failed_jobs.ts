import { LARAVEL, READ_ONLY, defineTool, laravelOf, projectNameField, textResult, withUiData } from "../mcp-helpers.js";
import { parseArtisanJson, runArtisan } from "../laravel-service.js";
import { maskSecrets } from "../secret-mask.js";

export default defineTool({
  name: "ddev_laravel_failed_jobs",
  description: "Failed queue jobs of the Laravel app as JSON (php artisan queue:failed). Recognisable secrets are masked. Retry them with ddev_laravel_queue_retry.",
  inputSchema: {
    project_name: projectNameField,
  },
  access: "read",
  requires: LARAVEL,
  annotations: () => READ_ONLY,
  ui: "table",
  async handler(_args, context) {
    const data = parseArtisanJson(await runArtisan(context.project, laravelOf(context), ["queue:failed", "--json"]));
    const jobs = Array.isArray(data) ? data : [];
    const result = { count: jobs.length, jobs: maskSecrets(jobs) };
    return withUiData(textResult(JSON.stringify(result, null, 2)), { kind: "failed_jobs", data: result });
  },
});
