import { z } from "zod";
import { defineTool, projectNameField, readOnlyInReadMode, textResult } from "../mcp-helpers.js";
import { runInProject } from "../ddev-command.js";
import { assertAccess } from "../access-policy.js";

export default defineTool({
  name: "ddev_xdebug",
  description: "Show or switch Xdebug in the web container. 'status' reads; 'on', 'off' and 'toggle' need --allow-write.",
  inputSchema: {
    action: z.enum(["status", "on", "off", "toggle"]).describe("What to do (default: status)").optional(),
    project_name: projectNameField,
  },
  access: "read",
  annotations: (level) => ({ ...readOnlyInReadMode(level), destructiveHint: false }),
  async handler({ action }, { accessLevel, project }) {
    const mode = action ?? "status";
    const reads = mode === "status";
    if (!reads) assertAccess(accessLevel, "write", `xdebug ${mode}`);
    // `ddev xdebug` is a project command: it only exists inside the project
    // directory, which runInProject uses as cwd. No --skip-hooks: custom
    // commands run no hooks, and DDEV v1.25 passes the wrong arguments to
    // them when a global flag comes first ("Invalid argument: xdebug").
    const output = await runInProject(project, ["xdebug", mode]);
    return textResult(output.trim() || `xdebug ${mode} done`);
  },
});
