import { z } from "zod";
import { defineTool, projectNameField, readOnlyInReadMode, textResult } from "../mcp-helpers.js";
import { assertAccess, composerAccess } from "../access-policy.js";
import { runInProject } from "../ddev-command.js";
import { InputError, splitArgs } from "../validation.js";

const JSON_SUPPORTED_COMMANDS = new Set([
  "show",
  "info",
  "list",
  "outdated",
  "depends",
  "why",
  "why-not",
  "status",
]);

export default defineTool({
  name: "ddev_composer_command",
  description:
    "Run a Composer command in the DDEV project (e.g. 'show', 'outdated --direct'). Without --allow-write only read-only subcommands (show, outdated, why, audit, validate, …) are allowed.",
  inputSchema: {
    command: z.string().min(1).describe("Composer command and arguments, without the leading 'composer'"),
    project_name: projectNameField,
  },
  access: "read",
  // Composer talks to package repositories, so the world is open.
  annotations: (level) => ({ ...readOnlyInReadMode(level), openWorldHint: true }),
  async handler({ command }, { accessLevel, project }) {
    const args = splitArgs(command);
    if (args.length === 0) {
      throw new InputError("Composer command is empty");
    }
    const required = composerAccess(args);
    assertAccess(accessLevel, required, `composer ${args[0]}`);
    if (JSON_SUPPORTED_COMMANDS.has(args[0]) && !args.some((arg) => arg.startsWith("--format") || arg === "-f")) {
      args.push("--format=json");
    }
    // Composer runs plugins and "pre-command-run" scripts for every command,
    // including show/outdated. In read mode, no project code may run.
    const globalOptions = accessLevel === "read" ? ["--no-plugins", "--no-scripts"] : [];

    const output = await runInProject(project, ["composer", ...globalOptions, ...args], {
      timeoutMs: 300_000,
      skipHooks: required === "read",
    });

    try {
      const json: unknown = JSON.parse(output);
      return textResult(`Composer command executed successfully (JSON):\n\n${JSON.stringify(json, null, 2)}`);
    } catch {
      return textResult(`Composer command executed successfully:\n\n${output}`);
    }
  },
});
