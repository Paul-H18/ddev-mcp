import { LARAVEL, READ_ONLY, defineTool, laravelOf, projectNameField, textResult } from "../mcp-helpers.js";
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
  async handler(_args, context) {
    const data = parseArtisanJson(await runArtisan(context.project, laravelOf(context), ["queue:failed", "--json"]));
    const jobs = Array.isArray(data) ? data : [];
    return textResult(JSON.stringify({ count: jobs.length, jobs: maskSecrets(jobs) }, null, 2));
  },
});
