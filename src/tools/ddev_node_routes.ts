import { z } from "zod";
import { NODE, READ_ONLY, appDirField, defineTool, nodeOf, projectNameField, textResult } from "../mcp-helpers.js";
import { fileRoutes } from "../node-routes.js";
import { InputError } from "../validation.js";

export default defineTool({
  name: "ddev_node_routes",
  description:
    "List the file-based routes of a Next.js app (app/ and pages/) or Nuxt app (pages/ and server/) with their files and, for API routes, HTTP methods. Reads files only; routes changed in code (rewrites, definePageMeta path, basePath) are not resolved.",
  inputSchema: {
    path: z.string().max(200).optional().describe("Only routes whose path contains this, e.g. /blog"),
    kind: z.enum(["page", "api"]).optional().describe("Only pages or only API routes"),
    app_dir: appDirField,
    project_name: projectNameField,
  },
  access: "read",
  requires: NODE,
  annotations: () => READ_ONLY,
  handler({ path, kind, app_dir }, context) {
    const app = nodeOf(context, app_dir);
    if (app.framework !== "next" && app.framework !== "nuxt") {
      throw new InputError(`Only Next.js and Nuxt have file-based routes; this app uses ${app.framework}.`);
    }
    const routes = fileRoutes(app).filter((route) => (!path || route.path.includes(path)) && (!kind || route.kind === kind));
    return Promise.resolve(textResult(JSON.stringify({ count: routes.length, routes }, null, 2)));
  },
});
