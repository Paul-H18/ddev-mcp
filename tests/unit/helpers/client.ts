import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { ListRootsRequestSchema, type CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { DDEVMCPServer, type ServerConfig } from "../../../src/ddev-mcp-server.js";
import type { ToolDefinition } from "../../../src/mcp-helpers.js";

export interface ConnectOptions {
  /** If set, the client offers the roots capability with these file:// URIs. */
  roots?: string[];
  /** Replace the built-in tools (for tests of the access model). */
  tools?: ToolDefinition[];
}

/** Connect an in-process MCP client to a fresh server instance. */
export async function connect(config: ServerConfig = {}, options: ConnectOptions = {}) {
  // The server checks the workspace for Laravel at connect time. Those ddev
  // calls are not what a test asks for, so they are dropped from the log.
  const log = process.env.FAKE_DDEV_LOG;
  const before = log && existsSync(log) ? readFileSync(log, "utf8") : "";
  const server = new DDEVMCPServer(config, options.tools);
  const client = new Client(
    { name: "unit-test", version: "1.0.0" },
    options.roots ? { capabilities: { roots: { listChanged: true } } } : {}
  );
  let roots = options.roots ?? [];
  if (options.roots) {
    client.setRequestHandler(ListRootsRequestSchema, () => ({
      roots: roots.map((uri) => ({ uri })),
    }));
  }
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  await server.frameworkSettled();
  if (log && existsSync(log)) writeFileSync(log, before);

  return {
    client,
    server,
    async call(name: string, args: Record<string, unknown> = {}) {
      const result = (await client.callTool({ name, arguments: args })) as CallToolResult;
      const text = result.content.map((c) => (c.type === "text" ? c.text : "")).join("\n");
      return { isError: result.isError === true, text };
    },
    /** Change the roots and tell the server, like a client whose workspace changed. */
    async setRoots(uris: string[]) {
      roots = uris;
      await client.sendRootsListChanged();
    },
    async close() {
      await client.close();
      await server.server.close();
    },
  };
}
