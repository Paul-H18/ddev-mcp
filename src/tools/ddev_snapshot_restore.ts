import { z } from "zod";
import { MODIFYING, defineTool, projectNameField, textResult } from "../mcp-helpers.js";
import { createSafetySnapshot, latestSnapshot, restoreSnapshot } from "../snapshot-service.js";
import { InputError } from "../validation.js";

export default defineTool({
  name: "ddev_snapshot_restore",
  description:
    "Restore a database snapshot; replaces the current database. Creates a safety snapshot first unless skip_snapshot is set. Needs --allow-destructive.",
  inputSchema: {
    name: z.string().optional().describe("Snapshot name (see ddev_snapshot_list)"),
    latest: z.boolean().optional().describe("Restore the latest snapshot instead of a named one"),
    skip_snapshot: z.boolean().optional().describe("Do not create a safety snapshot first (default: false)"),
    project_name: projectNameField,
  },
  access: "destructive",
  annotations: () => MODIFYING,
  async handler({ name, latest, skip_snapshot }, { project }) {
    if (!name && !latest) throw new InputError("Give a snapshot name or set latest: true");
    if (name && latest) throw new InputError("Give either a snapshot name or latest: true, not both");

    // Resolve 'latest' before the safety snapshot, which would otherwise be the latest.
    const snapshot = latest ? await latestSnapshot(project) : name;
    if (!snapshot) throw new InputError("The project has no snapshots");
    const safety = skip_snapshot ? undefined : await createSafetySnapshot(project, "restore");
    const output = await restoreSnapshot(project, snapshot);
    const note = safety ? `Safety snapshot: ${safety}\n\n` : "";
    return textResult(`${note}Snapshot '${snapshot}' restored:\n\n${output}`);
  },
});
