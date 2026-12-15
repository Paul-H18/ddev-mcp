import { MODIFYING, defineTool, projectNameField, textResult } from "../mcp-helpers.js";
import { runInProject } from "../ddev-command.js";

export default defineTool({
  name: "ddev_stop_project",
  description: "Stop a DDEV project. The database and files are kept. Needs --allow-write.",
  inputSchema: {
    project_name: projectNameField,
  },
  access: "write",
  // Stops containers but keeps all data.
  annotations: () => ({ ...MODIFYING, destructiveHint: false, idempotentHint: true }),
  async handler(_args, { project }) {
    const output = await runInProject(project, ["stop"], { timeoutMs: 300_000 });
    return textResult(output.trim() ? `Project stopped:\n\n${output.trim()}` : "Project stopped.");
  },
});
