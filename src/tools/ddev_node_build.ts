import { z } from "zod";
import { MODIFYING, NODE, appDirField, defineTool, nodeOf, projectNameField, textResult } from "../mcp-helpers.js";
import { DdevCommandError } from "../ddev-command.js";
import { combinedOutput, runInNodeApp, scriptCommand } from "../node-service.js";
import { truncate } from "../text.js";

const MAX_OUTPUT = 20_000;

export default defineTool({
  name: "ddev_node_build",
  description:
    "Build the frontend for production (the build script in package.json) and return the end of the output. A dev server running on the same folder can get confused by it and may need a restart.",
  inputSchema: {
    timeout_seconds: z.number().int().min(1).max(1800).optional().describe("Stop the build after this time (default 900)"),
    app_dir: appDirField,
    project_name: projectNameField,
  },
  access: "write",
  requires: NODE,
  annotations: () => ({ ...MODIFYING, openWorldHint: true }),
  async handler({ timeout_seconds, app_dir }, context) {
    const app = nodeOf(context, app_dir);
    const startedAt = Date.now();
    const result = await runInNodeApp(app, scriptCommand(app, "build"), { write: true, timeoutSeconds: timeout_seconds ?? 900 });
    const seconds = ((Date.now() - startedAt) / 1000).toFixed(1);
    const output = truncate(combinedOutput(result), MAX_OUTPUT, "tail");
    if (result.exitCode !== 0) throw new DdevCommandError(`Build failed after ${seconds} s (exit status ${result.exitCode}):\n\n${output}`);
    return textResult(`Build succeeded in ${seconds} s.\n\n${output}`);
  },
});
