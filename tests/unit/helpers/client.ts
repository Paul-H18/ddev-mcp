import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport, ProtocolError, type CallToolResult } from "@modelcontextprotocol/server";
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
    client.setRequestHandler("roots/list", () => ({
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
      let result: CallToolResult;
      try {
        result = (await client.callTool({ name, arguments: args })) as CallToolResult;
      } catch (error) {
        // SDK 2: unknown or disabled tools are a protocol error, not an isError result.
        if (error instanceof ProtocolError) return { isError: true, text: error.message, meta: undefined };
        throw error;
      }
      const text = result.content.map((c) => (c.type === "text" ? c.text : "")).join("\n");
      return { isError: result.isError === true, text, meta: result._meta };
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
