#!/usr/bin/env node
import { fileURLToPath } from "node:url";
import yargs from "yargs";
import { hideBin } from "yargs/helpers";
import { DDEVMCPServer } from "./ddev-mcp-server.js";
import { builtUiDir } from "./ui-resources.js";

async function main() {
  const argv = await yargs(hideBin(process.argv))
    .usage(
      "DDEV MCP Server - MCP server for DDEV development environments\n\n" +
        "Access levels (each includes the ones before it):\n" +
        "  read         default: status, lists, read-only SQL (runs in a read-only session)\n" +
        "  write        --allow-write: SQL writes, exec, composer require/update/...\n" +
        "  destructive  --allow-destructive: additionally DROP TABLE / TRUNCATE\n\n" +
        "Without project_name the project comes from the client's workspace roots or the server's directory."
    )
    .option("single-project", {
      alias: "p",
      type: "string",
      description: "Single Project Mode: Restrict server to single project (security isolation mode)",
    })
    .option("allow-write", {
      alias: "w",
      type: "boolean",
      description: "Enable write access (SQL writes, exec, composer require/update, ...)",
    })
    .option("allow-destructive", {
      alias: "D",
      type: "boolean",
      description: "Enable destructive access (includes --allow-write; DROP TABLE, TRUNCATE, ...)",
    })
    .option("allowed-commands", {
      alias: "c",
      type: "string",
      description: "Comma-separated list of allowed commands (whitelist)",
    })
    .example('ddev-mcp --allowed-commands "ddev_project_status,ddev_db_query"', '')
    .help()
    .alias("help", "h")
    .argv;

  const config = {
    defaultProjectName: argv.singleProject,
    allowWriteOperations: argv.allowWrite,
    allowDestructiveOperations: argv.allowDestructive,
    allowedCommands: argv.allowedCommands?.split(",").map((cmd) => cmd.trim()),
    // Built next to this file by `npm run build` (MCP Apps views for Claude Desktop).
    uiDir: builtUiDir(fileURLToPath(new URL("./ui/", import.meta.url))),
  };

  const server = new DDEVMCPServer(config);
  server.run().catch(console.error);
}

await main();
