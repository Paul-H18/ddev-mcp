import { NODE, READ_ONLY, appDirField, defineTool, nodeOf, projectNameField, textResult } from "../mcp-helpers.js";
import { DdevCommandError } from "../ddev-command.js";
import { combinedOutput, runInNodeApp } from "../node-service.js";
import { truncate } from "../text.js";

interface Outdated {
  current?: string;
  wanted?: string;
  latest?: string;
}

export default defineTool({
  name: "ddev_node_outdated",
  description:
    "List direct dependencies with a newer version: installed, allowed by package.json (wanted) and latest. Asks the npm registry; changes nothing.",
  inputSchema: { app_dir: appDirField, project_name: projectNameField },
  access: "read",
  requires: NODE,
  annotations: () => ({ ...READ_ONLY, openWorldHint: true }),
  async handler({ app_dir }, context) {
    const app = nodeOf(context, app_dir);
    // yarn and bun have no JSON report in their current versions; npm reads their node_modules as well.
    const command = app.packageManager === "pnpm" ? ["pnpm", "outdated", "--format", "json"] : ["npm", "outdated", "--json"];
    const result = await runInNodeApp(app, command);
    // Exit code 1 means "something is outdated".
    let data: unknown;
    try {
      data = JSON.parse(result.stdout.slice(Math.max(0, result.stdout.search(/^\{/m))) || "{}");
    } catch {
      data = undefined;
    }
    const failed = result.exitCode !== 0 && result.stdout.trim() === "";
    if (failed || data === null || typeof data !== "object" || "error" in data) {
      throw new DdevCommandError(`${command.slice(0, 2).join(" ")} failed: ${truncate(combinedOutput(result), 3000)}`);
    }
    const packages = Object.entries(data as Record<string, Outdated | Outdated[]>).map(([name, value]) => {
      const { current, wanted, latest } = Array.isArray(value) ? value[0] : value;
      return { name, current: current ?? "not installed", wanted, latest, dev: name in app.devDependencies };
    });
    return textResult(JSON.stringify({ count: packages.length, packages }, null, 2));
  },
});
