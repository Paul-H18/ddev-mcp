import { READ_ONLY, defineTool, projectNameField, textResult, withUiData } from "../mcp-helpers.js";
import { getProjectStatus } from "../project-service.js";

interface RawService {
  short_name?: string;
  status?: string;
  image?: string;
  exposed_ports?: string;
  host_ports?: string;
  http_url?: string;
  https_url?: string;
}

export default defineTool({
  name: "ddev_describe_services",
  description: "List the services (containers) of a DDEV project with status, image, ports and URLs.",
  inputSchema: {
    project_name: projectNameField,
  },
  access: "read",
  annotations: () => READ_ONLY,
  ui: "table",
  async handler(_args, { project }) {
    const status = await getProjectStatus(project);
    if (!status) {
      throw new Error(`DDEV project not found: ${project.name ?? project.cwd ?? "current"}`);
    }
    const services = Object.entries((status.services ?? {}) as Record<string, RawService>).map(([key, s]) => ({
      name: s.short_name ?? key,
      status: s.status ?? "unknown",
      image: s.image,
      exposed_ports: s.exposed_ports || undefined,
      host_ports: s.host_ports || undefined,
      url: s.https_url ?? s.http_url,
    }));
    const result = {
      project: status.name,
      status: status.status,
      services,
      mailpit_url: status.mailpit_https_url ?? status.mailpit_url,
    };
    return withUiData(textResult(JSON.stringify(result, null, 2)), { kind: "services", data: result });
  },
});
