import { READ_ONLY, defineTool, projectNameField, textResult } from "../mcp-helpers.js";
import { listDatabases } from "../database-service.js";

export default defineTool({
  name: "ddev_db_list_databases",
  description: "List all databases on the DDEV database server (PostgreSQL \\l, MySQL/MariaDB SHOW DATABASES).",
  inputSchema: {
    project_name: projectNameField,
  },
  access: "read",
  annotations: () => READ_ONLY,
  async handler(_args, { project }) {
    const { dbType, output } = await listDatabases(project);
    return textResult(`Databases (${dbType}):\n\n${output}`);
  },
});
