import { NODE, READ_ONLY, appDirField, defineTool, nodeOf, projectNameField, textResult } from "../mcp-helpers.js";

export default defineTool({
  name: "ddev_node_scripts",
  description: "List the scripts in package.json with their commands. Reads the file only; run one with ddev_node_run_script.",
  inputSchema: { app_dir: appDirField, project_name: projectNameField },
  access: "read",
  requires: NODE,
  annotations: () => READ_ONLY,
  handler({ app_dir }, context) {
    const app = nodeOf(context, app_dir);
    return Promise.resolve(
      textResult(JSON.stringify({ app_dir: app.dir, package_manager: app.packageManager, scripts: app.scripts }, null, 2))
    );
  },
});
