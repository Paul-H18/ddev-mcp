import { z } from "zod";
import { LARAVEL, READ_ONLY, defineTool, laravelOf, projectNameField, textResult } from "../mcp-helpers.js";
import { runLaravelPhp, splitMarked } from "../laravel-service.js";
import { CONFIG_SCRIPT } from "../laravel-php.js";
import { maskSecrets } from "../secret-mask.js";
import { assertConfigKey } from "../validation.js";

export default defineTool({
  name: "ddev_laravel_config",
  description:
    "Read Laravel config values as JSON (config('key')), with passwords, keys, tokens and URL credentials masked. Without key: the top-level config names. Boots the app.",
  inputSchema: {
    key: z.string().optional().describe("Config key in dot notation, e.g. database or mail.mailers.smtp"),
    project_name: projectNameField,
  },
  access: "read",
  requires: LARAVEL,
  annotations: () => READ_ONLY,
  async handler({ key }, context) {
    if (key) assertConfigKey(key);
    const output = await runLaravelPhp(context.project, laravelOf(context), CONFIG_SCRIPT, [key ?? ""]);
    const value: unknown = JSON.parse(splitMarked(output).result);
    const lastSegment = key?.split(".").pop() ?? "";
    return textResult(JSON.stringify(maskSecrets(value, lastSegment), null, 2));
  },
});
