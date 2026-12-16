import { z } from "zod";
import { LARAVEL, READ_ONLY, defineTool, laravelOf, projectNameField, textResult, withUiData } from "../mcp-helpers.js";
import { DdevCommandError } from "../ddev-command.js";
import { parseArtisanJson, runArtisan } from "../laravel-service.js";

export default defineTool({
  name: "ddev_laravel_routes",
  description:
    "List the Laravel routes as JSON (php artisan route:list), optionally filtered by path, method or name. Boots the app.",
  inputSchema: {
    path: z.string().max(200).optional().describe("Only routes whose URI contains this, e.g. api/users"),
    method: z
      .string()
      .regex(/^[A-Za-z|]{1,40}$/)
      .optional()
      .describe("Only routes with this HTTP method, e.g. GET or POST"),
    name: z.string().max(200).optional().describe("Only routes whose name contains this"),
    except_vendor: z.boolean().optional().describe("Hide routes defined by vendor packages"),
    project_name: projectNameField,
  },
  access: "read",
  requires: LARAVEL,
  annotations: () => READ_ONLY,
  ui: "table",
  async handler({ path, method, name, except_vendor }, context) {
    const args = ["route:list", "--json"];
    if (path) args.push(`--path=${path}`);
    if (method) args.push(`--method=${method}`);
    if (name) args.push(`--name=${name}`);
    if (except_vendor) args.push("--except-vendor");
    let routes: unknown;
    try {
      routes = parseArtisanJson(await runArtisan(context.project, laravelOf(context), args));
    } catch (error) {
      // Laravel reports "no matching routes" as an error.
      if (error instanceof DdevCommandError && /doesn't have any routes/i.test(error.message)) routes = [];
      else throw error;
    }
    const list = Array.isArray(routes) ? routes : [];
    const result = { count: list.length, routes: list };
    return withUiData(textResult(JSON.stringify(result, null, 2)), { kind: "routes", data: result });
  },
});
