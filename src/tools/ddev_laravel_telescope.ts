import { z } from "zod";
import { LARAVEL, READ_ONLY, defineTool, laravelOf, projectNameField, textResult } from "../mcp-helpers.js";
import { runLaravelPhp, splitMarked } from "../laravel-service.js";
import { TELESCOPE_SCRIPT } from "../laravel-php.js";
import { maskSecrets } from "../secret-mask.js";

const TYPES = [
  "batch",
  "cache",
  "client_request",
  "command",
  "dump",
  "event",
  "exception",
  "gate",
  "job",
  "log",
  "mail",
  "model",
  "notification",
  "query",
  "redis",
  "request",
  "schedule",
  "view",
] as const;

export default defineTool({
  name: "ddev_laravel_telescope",
  description:
    "Newest Laravel Telescope entries (requests, exceptions, queries, jobs, …) as JSON, optionally of one type. Recognisable secrets (passwords, tokens, keys, cookies) are masked; free text such as SQL or mail bodies may still contain sensitive data. Large entries are cut to 4000 characters.",
  inputSchema: {
    type: z.enum(TYPES).optional().describe("Only entries of this type"),
    limit: z.number().int().min(1).max(100).optional().describe("Number of entries (default 20)"),
    project_name: projectNameField,
  },
  access: "read",
  requires: { ...LARAVEL, package: "laravel/telescope" },
  annotations: () => READ_ONLY,
  async handler({ type, limit }, context) {
    const output = await runLaravelPhp(context.project, laravelOf(context), TELESCOPE_SCRIPT, [
      type ?? "",
      String(limit ?? 20),
    ]);
    const rows = JSON.parse(splitMarked(output).result) as { content?: unknown }[];
    // Large entries arrive cut (as { truncated, preview }); masking still applies to the preview.
    const entries = rows.map((row) => ({ ...row, content: maskSecrets(row.content) }));
    return textResult(JSON.stringify({ count: entries.length, entries }, null, 2));
  },
});
