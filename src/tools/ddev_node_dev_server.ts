import { z } from "zod";
import { MODIFYING, NODE, READ_ONLY, appDirField, defineTool, nodeOf, projectNameField, textResult } from "../mcp-helpers.js";
import { assertAccess } from "../access-policy.js";
import {
  DEV_CONFIG_FILE,
  devServerStatus,
  planDevServer,
  proposeConfig,
  restartDevServer,
  startDevServer,
  stopDevServer,
  writeConfig,
} from "../node-dev-server.js";
import { getProjectStatus } from "../project-service.js";

export default defineTool({
  name: "ddev_node_dev_server",
  description:
    "Control the frontend dev server (next dev, nuxt dev, vite). status shows whether it listens, its port and DDEV URL. start, stop and restart use the DDEV daemon that runs it (web_extra_daemons) or, without one, a background process in the container. configure shows the .ddev config that gives it a daemon and a DDEV URL, and writes it with write: true. Everything except status and the configure preview needs --allow-write.",
  inputSchema: {
    action: z.enum(["status", "start", "stop", "restart", "configure"]).optional().describe("Default: status"),
    script: z.string().min(1).max(200).optional().describe("package.json script that starts the dev server (default: dev)"),
    port: z.number().int().min(1024).max(65535).optional().describe("Port in the container (default: from the config or script, else 3000, Vite 5173; restart keeps the current one). A DDEV daemon has its port from the config"),
    write: z.boolean().optional().describe(`configure only: write .ddev/${DEV_CONFIG_FILE} instead of just showing it`),
    app_dir: appDirField,
    project_name: projectNameField,
  },
  access: "read",
  requires: NODE,
  annotations: (level) => (level === "read" ? READ_ONLY : { ...MODIFYING, openWorldHint: true }),
  async handler({ action = "status", script, port, write, app_dir }, context) {
    const app = nodeOf(context, app_dir);
    const changes = action === "configure" ? write === true : action !== "status";
    if (changes) assertAccess(context.accessLevel, "write", `ddev_node_dev_server ${action}`);
    const plan = planDevServer(app, { script, port });

    if (action === "configure") {
      const project = await getProjectStatus({ cwd: app.projectRoot });
      const { yaml } = proposeConfig(app, plan, String(project?.webserver_type ?? ""));
      if (!yaml) {
        return textResult(`Nothing to do: the daemon '${plan.daemon?.name}' and port ${plan.port} are already in the DDEV config.`);
      }
      if (!write) {
        return textResult(`Suggested .ddev/${DEV_CONFIG_FILE} (not written; pass write: true to write it):\n\n${yaml}`);
      }
      writeConfig(app, yaml);
      return textResult(`Wrote .ddev/${DEV_CONFIG_FILE}. Restart the project (ddev_restart_project) to activate it.\n\n${yaml}`);
    }
    const run = { status: devServerStatus, start: startDevServer, restart: restartDevServer, stop: stopDevServer }[action];
    return textResult(JSON.stringify(await run(app, plan, { script, port }), null, 2));
  },
});
