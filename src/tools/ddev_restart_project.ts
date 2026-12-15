import { MODIFYING, defineTool, projectNameField, textResult } from "../mcp-helpers.js";
import { runInProject } from "../ddev-command.js";

export default defineTool({
  name: "ddev_restart_project",
  description: "Restart a DDEV project (stop and start, runs its hooks). Needs --allow-write.",
  inputSchema: {
    project_name: projectNameField,
  },
  access: "write",
  annotations: () => ({ ...MODIFYING, destructiveHint: false, idempotentHint: true, openWorldHint: true }),
  async handler(_args, { project }) {
    const output = await runInProject(project, ["restart", "--skip-confirmation"], { timeoutMs: 600_000 });
    return textResult(output.trim() ? `Project restarted:\n\n${output.trim()}` : "Project restarted.");
  },
});
