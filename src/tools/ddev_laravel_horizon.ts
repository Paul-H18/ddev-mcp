import { LARAVEL, READ_ONLY, defineTool, laravelOf, projectNameField, textResult } from "../mcp-helpers.js";
import { DdevCommandError } from "../ddev-command.js";
import { runArtisan } from "../laravel-service.js";

export default defineTool({
  name: "ddev_laravel_horizon",
  description: "Status of Laravel Horizon and its supervisors (php artisan horizon:status, horizon:supervisors).",
  inputSchema: {
    project_name: projectNameField,
  },
  access: "read",
  requires: { ...LARAVEL, package: "laravel/horizon" },
  annotations: () => READ_ONLY,
  async handler(_args, context) {
    const info = laravelOf(context);
    let status: string;
    try {
      status = (await runArtisan(context.project, info, ["horizon:status"], { fullOutputOnError: true })).trim();
    } catch (error) {
      // horizon:status exits non-zero when Horizon is inactive or paused; that is still a status.
      if (!(error instanceof DdevCommandError)) throw error;
      status = error.message.replace(/^ddev exec failed: /, "");
    }
    let supervisors: string;
    try {
      supervisors = (await runArtisan(context.project, info, ["horizon:supervisors"])).trim();
    } catch (error) {
      supervisors = `(could not list supervisors: ${error instanceof Error ? error.message : String(error)})`;
    }
    return textResult(`Status:\n${status}\n\nSupervisors:\n${supervisors || "(none)"}`);
  },
});
