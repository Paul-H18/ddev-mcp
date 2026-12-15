import { READ_ONLY, defineTool, textResult } from "../mcp-helpers.js";
import { listProjects } from "../project-service.js";

export default defineTool({
  name: "ddev_list_projects",
  description: "List all DDEV projects with their status and information",
  inputSchema: {},
  access: "read",
  annotations: () => READ_ONLY,
  async handler() {
    const projects = await listProjects();
    const projectList = projects
      .map(
        (p) =>
          `• ${p.name} (${p.status})\n` +
          `  Location: ${p.shortroot || p.approot}\n` +
          `  Type: ${p.type}\n` +
          `  URLs: ${p.primary_url || "N/A"}\n`
      )
      .join("\n");
    return textResult(`Found ${projects.length} DDEV projects:\n\n${projectList}`);
  },
});
