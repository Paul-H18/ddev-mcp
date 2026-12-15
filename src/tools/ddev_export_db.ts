import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { ADDITIVE, defineTool, projectNameField, textResult } from "../mcp-helpers.js";
import { runInProject } from "../ddev-command.js";
import { timestamp } from "../snapshot-service.js";
import { projectRoot } from "../project-service.js";
import { resolveInsideProject } from "../project-paths.js";
import { InputError, assertDatabaseName, assertExportFileName } from "../validation.js";

const EXPORT_DIR = ".tarballs";

export default defineTool({
  name: "ddev_export_db",
  description:
    "Export the database to a dump file in the project's .tarballs/ folder (compression from the extension, default .sql.gz). Never overwrites a file.",
  inputSchema: {
    file: z.string().optional().describe("File name without path, e.g. backup.sql.gz (default: <db>-<timestamp>.sql.gz)"),
    database: z.string().optional().describe("Database name (default: db)"),
    project_name: projectNameField,
  },
  access: "read",
  // Writes a new file into the project; changes nothing that exists.
  annotations: () => ADDITIVE,
  async handler({ file, database }, { project }) {
    const db = database ? assertDatabaseName(database) : "db";
    const fileName = assertExportFileName(file ?? `${db}-${timestamp()}.sql.gz`);

    const root = await projectRoot(project);
    mkdirSync(join(root, EXPORT_DIR), { recursive: true });
    // .tarballs must not be a symlink pointing out of the project.
    const dir = resolveInsideProject(root, EXPORT_DIR);
    const path = join(dir, fileName);
    if (existsSync(path)) {
      throw new InputError(`${EXPORT_DIR}/${fileName} already exists; choose another file name`);
    }

    const args = ["export-db", "--file", path];
    if (database) args.push("--database", db);
    await runInProject(project, args, { timeoutMs: 600_000, skipHooks: true });
    return textResult(`Database '${db}' exported to ${EXPORT_DIR}/${fileName} (${path})`);
  },
});
