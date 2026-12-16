import { z } from "zod";
import { MODIFYING, NODE, appDirField, defineTool, nodeOf, projectNameField, textResult } from "../mcp-helpers.js";
import { devServerKind, runAndReport, scriptBody, scriptCommand } from "../node-service.js";
import { InputError } from "../validation.js";

export default defineTool({
  name: "ddev_node_run_script",
  description:
    "Run a script from package.json with the project's package manager (e.g. test, generate, format). Must end by itself; use ddev_node_dev_server for the dev server.",
  inputSchema: {
    script: z.string().min(1).max(200).describe("Script name from package.json (see ddev_node_scripts)"),
    args: z.array(z.string().max(1000)).max(50).optional().describe("Arguments for the script, one per entry"),
    timeout_seconds: z.number().int().min(1).max(1800).optional().describe("Stop the script after this time (default 600)"),
    app_dir: appDirField,
    project_name: projectNameField,
  },
  access: "write",
  requires: NODE,
  annotations: () => ({ ...MODIFYING, openWorldHint: true }),
  async handler({ script, args, timeout_seconds, app_dir }, context) {
    const app = nodeOf(context, app_dir);
    if (devServerKind(scriptBody(app, script))) {
      throw new InputError(`'${script}' starts a dev server, which runs until stopped. Use ddev_node_dev_server instead.`);
    }
    return textResult(await runAndReport(app, scriptCommand(app, script, args), timeout_seconds ?? 600, 30_000));
  },
});
