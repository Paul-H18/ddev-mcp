import { z } from "zod";
import { MODIFYING, NODE, appDirField, defineTool, nodeOf, projectNameField, textResult } from "../mcp-helpers.js";
import { runAndReport, type PackageManager } from "../node-service.js";

const INSTALL: Record<PackageManager, { normal: string[]; frozen: string[] }> = {
  npm: { normal: ["npm", "install", "--no-fund"], frozen: ["npm", "ci", "--no-fund"] },
  pnpm: { normal: ["pnpm", "install"], frozen: ["pnpm", "install", "--frozen-lockfile"] },
  // Yarn 1 and, as a deprecated alias of --immutable, current Yarn.
  yarn: { normal: ["yarn", "install"], frozen: ["yarn", "install", "--frozen-lockfile"] },
  bun: { normal: ["bun", "install"], frozen: ["bun", "install", "--frozen-lockfile"] },
};

export default defineTool({
  name: "ddev_node_install",
  description:
    "Install the packages from package.json with the project's package manager. With frozen: true exactly as in the lockfile (npm ci, --frozen-lockfile). Runs the packages' install scripts in the container.",
  inputSchema: {
    frozen: z.boolean().optional().describe("Install exactly the lockfile's versions and fail if it does not match"),
    app_dir: appDirField,
    project_name: projectNameField,
  },
  access: "write",
  requires: NODE,
  annotations: () => ({ ...MODIFYING, openWorldHint: true }),
  async handler({ frozen, app_dir }, context) {
    const app = nodeOf(context, app_dir);
    const command = INSTALL[app.packageManager][frozen ? "frozen" : "normal"];
    return textResult(await runAndReport(app, command, 900));
  },
});
