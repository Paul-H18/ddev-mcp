import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { McpServer, ResourceTemplate } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import { RootsListChangedNotificationSchema } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { tools as defaultTools } from "./tools/index.js";
import { getProjectStatus, listProjects } from "./project-service.js";
import { targetCwd, type ProjectTarget } from "./ddev-command.js";
import { errorResult, type ServerConfig, type ToolDefinition } from "./mcp-helpers.js";
import { InputError, assertProjectName } from "./validation.js";
import { accessLevelFromFlags, allows, type AccessLevel } from "./access-policy.js";
import { ddevRootsFromUris } from "./project-roots.js";
import { VERSION } from "./version.js";

export type { ServerConfig };

const ROOTS_TIMEOUT_MS = 5_000;

export class DDEVMCPServer {
  readonly server: McpServer;
  readonly accessLevel: AccessLevel;
  private readonly config: ServerConfig;
  private readonly tools: ToolDefinition[];
  private rootsCache?: Promise<string[]>;

  /** `toolList` exists for tests; the CLI always uses the built-in tools. */
  constructor(config: ServerConfig = {}, toolList: ToolDefinition[] = defaultTools) {
    if (config.defaultProjectName) assertProjectName(config.defaultProjectName);
    this.config = config;
    this.tools = toolList;
    this.accessLevel = accessLevelFromFlags({
      allowWrite: config.allowWriteOperations,
      allowDestructive: config.allowDestructiveOperations,
    });
    this.server = new McpServer({ name: "ddev-mcp", version: VERSION });
    this.server.server.setNotificationHandler(RootsListChangedNotificationSchema, () => {
      this.rootsCache = undefined;
    });

    for (const tool of this.enabledTools()) {
      this.registerTool(tool);
    }
    this.registerResources();
  }

  /** Tools offered under the current configuration. */
  enabledTools(): ToolDefinition[] {
    return this.tools.filter((tool) => {
      if (!allows(this.accessLevel, tool.access)) return false;
      if (this.config.defaultProjectName && tool.name === "ddev_list_projects") return false;
      if (this.config.allowedCommands?.length && !this.config.allowedCommands.includes(tool.name)) return false;
      return true;
    });
  }

  /**
   * Which project a call targets: the single project, an explicit name, the
   * one DDEV project in the client's roots, or (fallback) the server's cwd.
   */
  async resolveTarget(projectName?: string): Promise<ProjectTarget> {
    const configured = this.config.defaultProjectName;
    if (configured) {
      if (projectName && projectName !== configured) {
        throw new InputError(`Access denied: Project '${projectName}' is not the configured single project`);
      }
      return { name: configured };
    }
    if (projectName) return { name: projectName };

    const roots = await this.ddevRoots();
    if (roots.length > 1) {
      throw new InputError(
        `The workspace contains several DDEV projects (${roots.join(", ")}). Pass project_name to choose one.`
      );
    }
    return roots.length === 1 ? { cwd: roots[0] } : {};
  }

  /** DDEV project roots inside the client's MCP roots (empty if unsupported). */
  private ddevRoots(): Promise<string[]> {
    if (!this.server.server.getClientCapabilities()?.roots) return Promise.resolve([]);
    this.rootsCache ??= this.server.server
      .listRoots(undefined, { timeout: ROOTS_TIMEOUT_MS })
      .then(({ roots }) => ddevRootsFromUris(roots.map((root) => root.uri)))
      .catch(() => {
        this.rootsCache = undefined;
        return [];
      });
    return this.rootsCache;
  }

  private registerTool(tool: ToolDefinition): void {
    // In single-project mode the project is fixed, so the field is not offered.
    const shape = Object.fromEntries(
      Object.entries(tool.inputSchema).filter(([key]) => !(this.config.defaultProjectName && key === "project_name"))
    );

    this.server.registerTool(
      tool.name,
      {
        description: tool.description,
        // Strict: unknown fields (e.g. project_name in single-project mode) are rejected.
        inputSchema: z.object(shape).strict(),
        annotations: tool.annotations(this.accessLevel),
      },
      async (args: Record<string, unknown>) => {
        try {
          const project = await this.resolveTarget(args.project_name as string | undefined);
          return await tool.handler(args, { accessLevel: this.accessLevel, project });
        } catch (error) {
          return errorResult(error);
        }
      }
    );
  }

  private registerResources(): void {
    this.server.registerResource(
      "current",
      "ddev://current",
      {
        description: "Information about the current/default DDEV project context",
        mimeType: "application/json",
      },
      async (uri) => {
        const project = await getProjectStatus(await this.resolveTarget());
        const text = JSON.stringify(
          {
            project,
            serverConfig: {
              defaultProjectName: this.config.defaultProjectName,
              accessLevel: this.accessLevel,
            },
            timestamp: new Date().toISOString(),
          },
          null,
          2
        );
        return { contents: [{ uri: uri.href, mimeType: "application/json", text }] };
      }
    );

    this.server.registerResource(
      "config",
      "ddev://config",
      {
        description: "DDEV configuration (.ddev/config.yaml) of the configured or current project",
        mimeType: "application/yaml",
      },
      async (uri) => {
        const root = (await targetCwd(await this.resolveTarget())) ?? process.cwd();
        const text = await readFile(join(root, ".ddev", "config.yaml"), "utf8").catch(() => {
          throw new InputError(`No DDEV configuration found in ${root}`);
        });
        return { contents: [{ uri: uri.href, mimeType: "application/yaml", text }] };
      }
    );

    this.server.registerResource(
      "project-config",
      new ResourceTemplate("ddev://project/{name}/config", {
        list: async () => {
          const names = this.config.defaultProjectName
            ? [this.config.defaultProjectName]
            : (await listProjects()).map((p) => p.name);
          return {
            resources: names.map((name) => ({
              uri: `ddev://project/${name}/config`,
              name: `${name} config`,
              mimeType: "application/yaml",
            })),
          };
        },
      }),
      {
        description: "DDEV configuration (.ddev/config.yaml) of a project by name",
        mimeType: "application/yaml",
      },
      async (uri, variables) => {
        const name = Array.isArray(variables.name) ? variables.name[0] : variables.name;
        // resolveTarget validates the name and enforces single-project mode.
        const root = await targetCwd(await this.resolveTarget(decodeURIComponent(name ?? "")));
        if (!root) throw new InputError(`Project '${name}' not found`);
        const text = await readFile(join(root, ".ddev", "config.yaml"), "utf8").catch(() => {
          throw new InputError(`No DDEV configuration found for project '${name}'`);
        });
        return { contents: [{ uri: uri.href, mimeType: "application/yaml", text }] };
      }
    );
  }

  async connect(transport: Transport): Promise<void> {
    await this.server.connect(transport);
  }

  async run(): Promise<void> {
    await this.connect(new StdioServerTransport());
    process.on("SIGINT", () => {
      this.server.close().finally(() => process.exit(0)).catch(() => process.exit(1));
    });
    console.error("DDEV MCP server running on stdio");
  }
}
