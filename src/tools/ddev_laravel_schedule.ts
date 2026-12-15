import { LARAVEL, READ_ONLY, defineTool, laravelOf, projectNameField, textResult } from "../mcp-helpers.js";
import { DdevCommandError } from "../ddev-command.js";
import { parseArtisanJson, runArtisan } from "../laravel-service.js";

export default defineTool({
  name: "ddev_laravel_schedule",
  description: "Scheduled tasks of the Laravel app with their next run (php artisan schedule:list).",
  inputSchema: {
    project_name: projectNameField,
  },
  access: "read",
  requires: LARAVEL,
  annotations: () => READ_ONLY,
  async handler(_args, context) {
    const info = laravelOf(context);
    try {
      const data = parseArtisanJson(await runArtisan(context.project, info, ["schedule:list", "--json"]));
      return textResult(JSON.stringify(data, null, 2));
    } catch (error) {
      // Laravel versions before --json existed print a table.
      if (!(error instanceof DdevCommandError && /--json/.test(error.message))) throw error;
      return textResult((await runArtisan(context.project, info, ["schedule:list"])).trim());
    }
  },
});
