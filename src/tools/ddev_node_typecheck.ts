import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join, posix } from "node:path";
import { z } from "zod";
import { NODE, READ_ONLY, appDirField, defineTool, nodeOf, projectNameField, textResult } from "../mcp-helpers.js";
import { DdevCommandError } from "../ddev-command.js";
import { combinedOutput, existsInApp, findBin, pathsInApp, runInNodeApp, type NodeApp } from "../node-service.js";
import { parseJsonc, parseTscOutput, summarize, uniqueFindings, type Finding } from "../node-reports.js";
import { truncate } from "../text.js";
import { InputError } from "../validation.js";

const MAX_CONFIGS = 10;

interface TsConfig {
  files?: unknown;
  include?: unknown;
  references?: unknown;
}

const isEmptyList = (value: unknown): boolean => Array.isArray(value) && value.length === 0;

/**
 * The configs to check one by one, following references at any depth. A
 * tsconfig.json with `"files": []` and `references` (Nuxt 4, Vite templates)
 * checks nothing itself, and tsc would report success; its references are what
 * has to be checked. `skipped` has those above the limit or outside the project.
 */
export function configsToCheck(app: NodeApp, config: string): { configs: string[]; skipped: string[] } {
  const found: string[] = [];
  const skipped: string[] = [];
  const seen = new Set([config]);
  // Grows while it is walked.
  const queue = [config];
  for (const file of queue) {
    if (posix.join(app.dir, file).startsWith("..")) {
      skipped.push(file);
      continue;
    }
    // A missing reference is listed, so the caller can report it.
    if (file !== config && !existsInApp(app, file)) {
      found.push(file);
      continue;
    }
    let data: TsConfig | null;
    try {
      data = parseJsonc(readFileSync(join(app.root, file), "utf8")) as TsConfig | null;
    } catch (error) {
      throw new InputError(`Could not read ${file}: ${error instanceof Error ? error.message : String(error)}`);
    }
    const references = Array.isArray(data?.references) ? (data.references as ({ path?: unknown } | null)[]) : [];
    const paths = references
      .map((reference) => reference?.path)
      .filter((path): path is string => typeof path === "string")
      .map((path) => {
        const target = posix.join(posix.dirname(file), path);
        return target.endsWith(".json") ? target : posix.join(target, "tsconfig.json");
      });
    const empty = isEmptyList(data?.files) && (!data?.include || isEmptyList(data.include));
    if (!empty || paths.length === 0) found.push(file);
    for (const path of paths) {
      if (!seen.has(path)) queue.push(path);
      seen.add(path);
    }
  }
  return { configs: found.slice(0, MAX_CONFIGS), skipped: [...skipped, ...found.slice(MAX_CONFIGS)] };
}

export default defineTool({
  name: "ddev_node_typecheck",
  description:
    "Type-check the app with its own TypeScript (tsc --noEmit, or vue-tsc for Vue and Nuxt) and return the errors with file, line and code. Follows project references and writes nothing into the project.",
  inputSchema: {
    tsconfig: z.string().max(300).optional().describe("tsconfig file relative to the app (default: tsconfig.json)"),
    limit: z.number().int().min(1).max(500).optional().describe("Number of errors to return (default 100)"),
    app_dir: appDirField,
    project_name: projectNameField,
  },
  access: "read",
  requires: NODE,
  annotations: () => READ_ONLY,
  async handler({ tsconfig, limit, app_dir }, context) {
    const app = nodeOf(context, app_dir);
    if (!tsconfig && !existsInApp(app, "tsconfig.json")) throw new InputError("The app has no tsconfig.json.");
    const config = posix.normalize(pathsInApp(app, [tsconfig ?? "tsconfig.json"])[0]);

    const usesVue = app.framework === "nuxt" || "vue" in app.dependencies || "vue" in app.devDependencies;
    const bin = usesVue ? findBin(app, "vue-tsc") : findBin(app, "tsc");
    if (!bin) {
      throw new InputError(
        usesVue
          ? "vue-tsc is not installed; tsc alone cannot check .vue files. Add vue-tsc and typescript as dev dependencies (ddev_node_add)."
          : "TypeScript is not installed in this app (no node_modules/.bin/tsc)."
      );
    }

    const { configs, skipped } = configsToCheck(app, config);
    if (configs.length === 0) throw new InputError(`${config} and its references contain no files to check inside the project.`);
    const missing = configs.filter((file) => !existsInApp(app, file));
    if (missing.length > 0) {
      const hint = app.framework === "nuxt" ? " Nuxt generates it: install the packages or run 'nuxt prepare' first." : "";
      throw new InputError(`${missing.join(", ")} does not exist.${hint}`);
    }

    const findings: Finding[] = [];
    for (const file of configs) {
      // An incremental build file would otherwise be written into the project, even with --noEmit.
      const key = createHash("sha256").update(`${app.containerDir}\n${file}`).digest("hex").slice(0, 16);
      const command = [bin, "--noEmit", "--pretty", "false", "--incremental", "--tsBuildInfoFile", `/tmp/ddev-mcp-${key}.tsbuildinfo`, "-p", file];
      const result = await runInNodeApp(app, command, { timeoutSeconds: 300 });
      const found = parseTscOutput(result.stdout);
      if (result.exitCode !== 0 && found.length === 0) {
        throw new DdevCommandError(`Type check of ${file} failed: ${truncate(combinedOutput(result) || `exit status ${result.exitCode}`, 5000)}`);
      }
      findings.push(...found);
    }
    const { warnings: _warnings, ...summary } = summarize(uniqueFindings(findings), limit ?? 100);
    return textResult(JSON.stringify({ checked: configs, ...(skipped.length > 0 ? { not_checked: skipped } : {}), ...summary }, null, 2));
  },
});
