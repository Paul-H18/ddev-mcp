import { z } from "zod";
import { MODIFYING, NODE, appDirField, defineTool, nodeOf, projectNameField, textResult } from "../mcp-helpers.js";
import { runAndReport, type PackageManager } from "../node-service.js";
import { assertPackageSpec } from "../validation.js";

const ADD: Record<PackageManager, { command: string[]; dev: string }> = {
  npm: { command: ["npm", "install", "--no-fund"], dev: "--save-dev" },
  pnpm: { command: ["pnpm", "add"], dev: "--save-dev" },
  yarn: { command: ["yarn", "add"], dev: "--dev" },
  bun: { command: ["bun", "add"], dev: "--dev" },
};

export default defineTool({
  name: "ddev_node_add",
  description:
    "Add packages from the npm registry to package.json and install them, with the project's package manager. Installs run the packages' install scripts in the container, so check the names.",
  inputSchema: {
    packages: z.array(z.string()).min(1).max(30).describe("Package names, optionally with a version: zod, @nuxt/image, react@^19.0.0"),
    dev: z.boolean().optional().describe("Add as dev dependencies"),
    app_dir: appDirField,
    project_name: projectNameField,
  },
  access: "write",
  requires: NODE,
  annotations: () => ({ ...MODIFYING, openWorldHint: true }),
  async handler({ packages, dev, app_dir }, context) {
    const app = nodeOf(context, app_dir);
    const add = ADD[app.packageManager];
    const command = [...add.command, ...(dev ? [add.dev] : []), ...packages.map(assertPackageSpec)];
    return textResult(await runAndReport(app, command, 600));
  },
});
