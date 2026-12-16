import { READ_ONLY, defineTool, projectNameField, textResult, withUiData } from "../mcp-helpers.js";
import { listSnapshots } from "../snapshot-service.js";

export default defineTool({
  name: "ddev_snapshot_list",
  description: "List the database snapshots of the DDEV project.",
  inputSchema: {
    project_name: projectNameField,
  },
  access: "read",
  annotations: () => READ_ONLY,
  ui: "table",
  async handler(_args, { project }) {
    const snapshots = await listSnapshots(project);
    const text =
      snapshots.length === 0
        ? "No snapshots."
        : `${snapshots.length} snapshot(s):\n\n${snapshots.map((s) => `• ${s.name}${s.created ? ` (${s.created})` : ""}`).join("\n")}`;
    return withUiData(textResult(text), { kind: "snapshots", data: { snapshots } });
  },
});
