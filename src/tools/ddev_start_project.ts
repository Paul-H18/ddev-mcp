import { MODIFYING, defineTool, projectNameField, textResult, withUiData } from "../mcp-helpers.js";
import { projectEvent } from "../project-events.js";
import { runInProject } from "../ddev-command.js";

export default defineTool({
  name: "ddev_start_project",
  description: "Start a DDEV project (runs its start hooks). Needs --allow-write.",
  inputSchema: {
    project_name: projectNameField,
  },
  access: "write",
  // Starting pulls images and runs hooks; it does not delete data.
  annotations: () => ({ ...MODIFYING, destructiveHint: false, idempotentHint: true, openWorldHint: true }),
  ui: "event",
  async handler(_args, { project }) {
    const output = await runInProject(project, ["start", "--skip-confirmation"], { timeoutMs: 600_000 });
    const result = textResult(output.trim() ? `Project started:\n\n${output.trim()}` : "Project started.");
    return withUiData(result, projectEvent("start", output));
  },
});
