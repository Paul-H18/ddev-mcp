import { READ_ONLY, defineTool, projectNameField, textResult } from "../mcp-helpers.js";
import { listSnapshots } from "../snapshot-service.js";

export default defineTool({
  name: "ddev_snapshot_list",
  description: "List the database snapshots of the DDEV project.",
  inputSchema: {
    project_name: projectNameField,
  },
  access: "read",
  annotations: () => READ_ONLY,
  async handler(_args, { project }) {
    const snapshots = await listSnapshots(project);
    if (snapshots.length === 0) return textResult("No snapshots.");
    return textResult(`${snapshots.length} snapshot(s):\n\n${snapshots.map((s) => `• ${s.name}${s.created ? ` (${s.created})` : ""}`).join("\n")}`);
  },
});
