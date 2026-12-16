import { z } from "zod";
import { NODE, READ_ONLY, appDirField, defineTool, nodeOf, projectNameField, textResult } from "../mcp-helpers.js";
import { DdevCommandError } from "../ddev-command.js";
import { combinedOutput, findBin, installedVersion, pathsInApp, runInNodeApp } from "../node-service.js";
import { parseEslintJson, summarize } from "../node-reports.js";
import { truncate } from "../text.js";
import { InputError } from "../validation.js";

export default defineTool({
  name: "ddev_node_lint",
  description:
    "Run the project's ESLint and return its findings (file, line, rule, message), errors first. Never fixes anything. Runs the project's ESLint config, but no package.json script.",
  inputSchema: {
    paths: z.array(z.string().max(500)).max(50).optional().describe("Files or folders relative to the app (default: all)"),
    errors_only: z.boolean().optional().describe("Leave out warnings"),
    limit: z.number().int().min(1).max(500).optional().describe("Number of findings to return (default 100)"),
    app_dir: appDirField,
    project_name: projectNameField,
  },
  access: "read",
  requires: NODE,
  annotations: () => READ_ONLY,
  async handler({ paths, errors_only, limit, app_dir }, context) {
    const app = nodeOf(context, app_dir);
    const bin = findBin(app, "eslint");
    if (!bin) throw new InputError("ESLint is not installed in this app (no node_modules/.bin/eslint).");
    const args = ["--format", "json"];
    if (errors_only) args.push("--quiet");
    // Before ESLint 9, a folder only means its .js files unless told otherwise.
    const major = Number((installedVersion(app, "eslint") ?? "9").split(".")[0]);
    if (major < 9) args.push("--ext", ".js,.jsx,.mjs,.cjs,.ts,.tsx,.mts,.cts,.vue");
    const targets = pathsInApp(app, paths?.length ? paths : ["."]);

    const result = await runInNodeApp(app, [bin, ...args, "--", ...targets], { timeoutSeconds: 300 });
    const findings = parseEslintJson(result.stdout, app.containerDir);
    // Exit code 1 means "errors found"; 2 is a crash or a broken config.
    if (!findings || result.exitCode > 1) {
      throw new DdevCommandError(`ESLint failed: ${truncate(combinedOutput(result) || `exit status ${result.exitCode}`, 5000)}`);
    }
    return textResult(JSON.stringify(summarize(findings, limit ?? 100), null, 2));
  },
});
