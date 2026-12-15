import { z } from "zod";
import { READ_ONLY, defineTool, projectNameField, textResult } from "../mcp-helpers.js";
import { describeTable } from "../database-service.js";

export default defineTool({
  name: "ddev_db_describe_table",
  description: "Show the structure of a table (PostgreSQL \\d, MySQL/MariaDB DESCRIBE).",
  inputSchema: {
    table: z.string().describe("Table name, optionally schema-qualified (schema.table)"),
    database: z.string().optional().describe("Database name (optional, defaults to 'db')"),
    project_name: projectNameField,
  },
  access: "read",
  annotations: () => READ_ONLY,
  async handler({ table, database }, { project }) {
    const { dbType, output } = await describeTable(project, table, database);
    return textResult(`Structure of '${table}' (${dbType}):\n\n${output}`);
  },
});
