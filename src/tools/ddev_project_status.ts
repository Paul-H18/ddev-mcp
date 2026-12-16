import { READ_ONLY, defineTool, projectNameField, textResult, withUiData } from "../mcp-helpers.js";
import { getProjectStatus } from "../project-service.js";

export default defineTool({
  name: "ddev_project_status",
  description: "Get the current status and configuration of a DDEV project",
  inputSchema: {
    project_name: projectNameField,
  },
  access: "read",
  annotations: () => READ_ONLY,
  ui: "status",
  async handler(_args, { project }) {
    const projectInfo = await getProjectStatus(project);
    if (!projectInfo) {
      return textResult(`DDEV project not found: ${project.name ?? project.cwd ?? "current"}`);
    }
    return withUiData(textResult(`DDEV Project Status:\n\n${JSON.stringify(projectInfo, null, 2)}`), {
      kind: "project",
      data: projectInfo,
    });
  },
});
