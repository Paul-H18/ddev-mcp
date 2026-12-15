import { z } from "zod";
import { MODIFYING, defineTool, projectNameField, textResult } from "../mcp-helpers.js";
import { runInProject } from "../ddev-command.js";

export default defineTool({
  name: "ddev_exec_command",
  description:
    "Execute a shell command inside the DDEV web container (runs via bash -c in the container; pipes and && work). Needs --allow-write.",
  inputSchema: {
    command: z.string().min(1).describe("Command to execute in the web container"),
    project_name: projectNameField,
  },
  access: "write",
  // Arbitrary commands: may change anything in the project and reach the network.
  annotations: () => ({ ...MODIFYING, openWorldHint: true }),
  async handler({ command }, { project }) {
    // The command is a single argument: the host never interprets it, only
    // bash inside the container does.
    const output = await runInProject(project, ["exec", "--raw", "--", "bash", "-c", command]);
    return textResult(`Command executed successfully:\n\n${output}`);
  },
});
