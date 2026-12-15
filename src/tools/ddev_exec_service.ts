import { z } from "zod";
import { MODIFYING, defineTool, projectNameField, textResult } from "../mcp-helpers.js";
import { runInProject } from "../ddev-command.js";
import { assertServiceName, assertUserName } from "../validation.js";

export default defineTool({
  name: "ddev_exec_service",
  description:
    "Execute a shell command in a DDEV service container such as db or redis (runs via sh -c in the container). Needs --allow-write.",
  inputSchema: {
    service: z.string().describe("Service name, e.g. db, redis, web"),
    command: z.string().min(1).describe("Command to execute in the container"),
    user: z.string().optional().describe("User inside the container (default: the service's default user)"),
    project_name: projectNameField,
  },
  access: "write",
  annotations: () => ({ ...MODIFYING, openWorldHint: true }),
  async handler({ service, command, user }, { project }) {
    const args = ["exec", "-s", assertServiceName(service)];
    if (user) args.push("-u", assertUserName(user));
    // sh instead of bash: not every service image ships bash. The command is
    // one argument and only the shell inside the container interprets it.
    args.push("--raw", "--", "sh", "-c", command);
    const output = await runInProject(project, args);
    return textResult(`Command executed in service '${service}':\n\n${output}`);
  },
});
