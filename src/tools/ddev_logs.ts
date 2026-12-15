import { z } from "zod";
import { READ_ONLY, defineTool, projectNameField, textResult } from "../mcp-helpers.js";
import { runDdevFull, targetCwd } from "../ddev-command.js";
import { assertServiceName } from "../validation.js";

// docker logs prefixes each line with an RFC 3339 timestamp when asked to.
const TIMESTAMP = /^(\d{4}-\d{2}-\d{2}T\S+)\s/;

/**
 * Merge stdout and stderr of `ddev logs -t` in time order. The container
 * writes to both streams, and execFile cannot interleave them.
 */
export function mergeLogStreams(stdout: string, stderr: string, keepTimestamps: boolean): string {
  const lines = [...stdout.split("\n"), ...stderr.split("\n")].filter((line) => line.trim() !== "");
  const stamped = lines.map((line, index) => ({ line, index, time: line.match(TIMESTAMP)?.[1] ?? "" }));
  stamped.sort((a, b) => (a.time === b.time ? a.index - b.index : a.time < b.time ? -1 : 1));
  return stamped.map(({ line }) => (keepTimestamps ? line : line.replace(TIMESTAMP, ""))).join("\n");
}

export default defineTool({
  name: "ddev_logs",
  description: "Show the recent container logs of a DDEV service (web by default, also db, redis, ...).",
  inputSchema: {
    service: z.string().optional().describe("Service name (default: web)"),
    tail: z.number().int().min(1).max(5000).optional().describe("Number of lines (default: 100, max: 5000)"),
    timestamps: z.boolean().optional().describe("Show timestamps (default: false)"),
    project_name: projectNameField,
  },
  access: "read",
  // Logs change all the time, so repeated calls differ.
  annotations: () => ({ ...READ_ONLY, idempotentHint: false }),
  async handler({ service, tail, timestamps }, { project }) {
    const name = assertServiceName(service ?? "web");
    const cwd = await targetCwd(project);
    const { stdout, stderr } = await runDdevFull(["logs", "-s", name, "--tail", String(tail ?? 100), "-t"], {
      cwd,
      skipHooks: true,
      timeoutMs: 60_000,
    });
    const logs = mergeLogStreams(stdout, stderr, timestamps ?? false);
    return textResult(logs ? `Logs of service '${name}':\n\n${logs}` : `No log output for service '${name}'.`);
  },
});
