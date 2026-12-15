import { z } from "zod";
import { READ_ONLY, defineTool, projectNameField, textResult } from "../mcp-helpers.js";
import { listTables } from "../database-service.js";

export default defineTool({
  name: "ddev_db_list_tables",
  description: "List all tables in the DDEV database (PostgreSQL \\dt, MySQL/MariaDB SHOW TABLES).",
  inputSchema: {
    database: z.string().optional().describe("Database name (optional, defaults to 'db')"),
    project_name: projectNameField,
  },
  access: "read",
  annotations: () => READ_ONLY,
  async handler({ database }, { project }) {
    const { dbType, output } = await listTables(project, database);
    return textResult(`Tables (${dbType}):\n\n${output}`);
  },
});
