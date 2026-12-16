import { z } from "zod";
import { NODE, READ_ONLY, appDirField, defineTool, nodeOf, projectNameField, textResult } from "../mcp-helpers.js";
import { devServerLog, planDevServer } from "../node-dev-server.js";
import { maskString } from "../secret-mask.js";
import { truncate } from "../text.js";

export default defineTool({
  name: "ddev_node_dev_log",
  description:
    "Recent output of the frontend dev server: compile errors, warnings, requests. Works for a server started by ddev_node_dev_server and for one that DDEV runs as a daemon.",
  inputSchema: {
    lines: z.number().int().min(1).max(2000).optional().describe("Number of lines from the end (default 100)"),
    app_dir: appDirField,
    project_name: projectNameField,
  },
  access: "read",
  requires: NODE,
  // The log changes all the time, so repeated calls differ.
  annotations: () => ({ ...READ_ONLY, idempotentHint: false }),
  async handler({ lines, app_dir }, context) {
    const app = nodeOf(context, app_dir);
    const { source, text } = await devServerLog(app, planDevServer(app), lines ?? 100);
    if (!text) return textResult("No dev server output. Is it started? See ddev_node_dev_server.");
    return textResult(`Source: ${source}\n\n${truncate(maskString(text), 30_000, "tail")}`);
  },
});
