import { z } from "zod";
import { LARAVEL, READ_ONLY, defineTool, laravelOf, projectNameField, textResult } from "../mcp-helpers.js";
import { parseArtisanJson, runArtisan } from "../laravel-service.js";

export default defineTool({
  name: "ddev_laravel_about",
  description:
    "Overview of the Laravel app (php artisan about): versions, environment, cache and driver settings. Boots the app, so its service providers run.",
  inputSchema: {
    only: z
      .string()
      .regex(/^[A-Za-z][A-Za-z0-9 _-]{0,40}$/)
      .optional()
      .describe("Only this section, e.g. environment, cache or drivers"),
    project_name: projectNameField,
  },
  access: "read",
  requires: LARAVEL,
  annotations: () => READ_ONLY,
  async handler({ only }, context) {
    const args = ["about", "--json"];
    if (only) args.push(`--only=${only}`);
    const data = parseArtisanJson(await runArtisan(context.project, laravelOf(context), args));
    return textResult(JSON.stringify(data, null, 2));
  },
});
