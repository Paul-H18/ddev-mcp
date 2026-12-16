import { closeSync, openSync, readSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { LARAVEL, READ_ONLY, defineTool, laravelOf, projectNameField, textResult, withUiData } from "../mcp-helpers.js";
import type { CallToolResult } from "@modelcontextprotocol/server";
import { LOG_LEVELS, groupEntries, parseLaravelLog, type LogLevel } from "../laravel-log.js";
import type { LaravelInfo } from "../laravel-service.js";
import { resolveInsideProject } from "../project-paths.js";
import { InputError, assertLogFileName } from "../validation.js";

const MAX_BYTES = 2 * 1024 * 1024;

/** The last `max` bytes of a file. */
function readTail(path: string, max: number): { text: string; cut: boolean } {
  const size = statSync(path).size;
  const length = Math.min(size, max);
  const buffer = Buffer.alloc(length);
  const fd = openSync(path, "r");
  try {
    readSync(fd, buffer, 0, length, size - length);
  } finally {
    closeSync(fd);
  }
  return { text: buffer.toString("utf8"), cut: size > max };
}

export default defineTool({
  name: "ddev_laravel_log",
  description:
    "Recent entries of the Laravel log (storage/logs), newest first, with identical exceptions grouped (count, first/last seen, stack trace). Reads files only.",
  inputSchema: {
    file: z.string().optional().describe("Log file in storage/logs (default: the most recently changed .log file)"),
    level: z.enum(LOG_LEVELS).optional().describe("Minimum level, e.g. error"),
    limit: z.number().int().min(1).max(200).optional().describe("Number of groups (default 20)"),
    project_name: projectNameField,
  },
  access: "read",
  requires: LARAVEL,
  annotations: () => READ_ONLY,
  ui: "table",
  handler({ file, level, limit }, context) {
    return Promise.resolve(readLog(laravelOf(context), file, level, limit));
  },
});

function readLog(info: LaravelInfo, file?: string, level?: LogLevel, limit?: number): CallToolResult {
  const dir = join(info.root, "storage", "logs");
  let name = file ? assertLogFileName(file) : undefined;
  if (!name) {
    let logs: { name: string; mtime: number }[] = [];
    try {
      logs = readdirSync(dir)
        .filter((f) => f.endsWith(".log"))
        .map((f) => ({ name: f, mtime: statSync(join(dir, f)).mtimeMs }));
    } catch {
      // No log folder yet.
    }
    if (logs.length === 0) return textResult("No log files in storage/logs.");
    name = logs.sort((a, b) => b.mtime - a.mtime)[0].name;
  }
  let path: string;
  try {
    path = resolveInsideProject(info.root, join("storage", "logs", name));
  } catch (error) {
    throw new InputError(`Log file storage/logs/${name}: ${error instanceof Error ? error.message : String(error)}`);
  }
  const { text, cut } = readTail(path, MAX_BYTES);
  const entries = parseLaravelLog(text);
  const groups = groupEntries(entries, { level, limit });
  const result = { file: `storage/logs/${name}`, entries_read: entries.length, only_last_2_mib: cut, groups };
  return withUiData(textResult(JSON.stringify(result, null, 2)), { kind: "log", data: result });
}
