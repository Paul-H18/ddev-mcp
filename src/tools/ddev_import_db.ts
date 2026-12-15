import { z } from "zod";
import { MODIFYING, defineTool, projectNameField, textResult } from "../mcp-helpers.js";
import { runInProject } from "../ddev-command.js";
import { createSafetySnapshot } from "../snapshot-service.js";
import { projectRoot } from "../project-service.js";
import { resolveInsideProject } from "../project-paths.js";
import { assertDatabaseName } from "../validation.js";

export default defineTool({
  name: "ddev_import_db",
  description:
    "Import a SQL dump from the project folder; replaces the database. Creates a safety snapshot first unless skip_snapshot is set. Needs --allow-destructive.",
  inputSchema: {
    file: z.string().describe("Dump file, relative to the project root (e.g. .tarballs/db.sql.gz)"),
    database: z.string().optional().describe("Target database (default: db)"),
    skip_snapshot: z.boolean().optional().describe("Do not create a safety snapshot first (default: false)"),
    project_name: projectNameField,
  },
  access: "destructive",
  annotations: () => MODIFYING,
  async handler({ file, database, skip_snapshot }, { project }) {
    if (database) assertDatabaseName(database);
    const path = resolveInsideProject(await projectRoot(project), file);

    const safety = skip_snapshot ? undefined : await createSafetySnapshot(project, "import");
    const args = ["import-db", "--file", path, "--no-progress"];
    if (database) args.push("--database", database);
    const output = await runInProject(project, args, { timeoutMs: 600_000 });
    const note = safety ? `Safety snapshot: ${safety}\n\n` : "";
    return textResult(`${note}Imported ${file}:\n\n${output}`);
  },
});
