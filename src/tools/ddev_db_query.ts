import { z } from "zod";
import { defineTool, projectNameField, readOnlyInReadMode, textResult } from "../mcp-helpers.js";
import { dbQuery } from "../database-service.js";

export default defineTool({
  name: "ddev_db_query",
  description:
    "Execute a SQL query on the DDEV database (MySQL, MariaDB or PostgreSQL). Read-only by default: the query runs in a read-only session. Writes need --allow-write, DROP TABLE and TRUNCATE need --allow-destructive.",
  inputSchema: {
    query: z.string().min(1).describe("SQL query to execute"),
    database: z.string().optional().describe("Database name (optional, defaults to 'db')"),
    project_name: projectNameField,
  },
  access: "read",
  annotations: readOnlyInReadMode,
  async handler({ query, database }, { accessLevel, project }) {
    const output = await dbQuery(query, accessLevel, project, database);
    return textResult(output);
  },
});
