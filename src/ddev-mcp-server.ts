import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { McpServer, ResourceTemplate, type CallToolResult, type RegisteredTool, type Transport } from "@modelcontextprotocol/server";
import { RESOURCE_MIME_TYPE, registerAppResource, registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import { z } from "zod";
import { tools as defaultTools } from "./tools/index.js";
import { getProjectStatus, listProjects, projectRoot } from "./project-service.js";
import { targetCwd, type ProjectTarget } from "./ddev-command.js";
import { errorResult, type ServerConfig, type ToolDefinition } from "./mcp-helpers.js";
import { UI_DATA_KEY, UI_VIEWS, type UiView } from "./ui-contract.js";
import { readUiHtml } from "./ui-resources.js";
import { InputError, assertProjectName } from "./validation.js";
import { accessLevelFromFlags, allows, type AccessLevel } from "./access-policy.js";
import { ddevRootsFromUris, findDdevRoot } from "./project-roots.js";
import { detectLaravel, laravelForTarget, type LaravelInfo } from "./laravel-service.js";
import { detectNodeApps, nodeForTarget } from "./node-service.js";
import { VERSION } from "./version.js";

export type { ServerConfig };

const ROOTS_TIMEOUT_MS = 5_000;
const FRAMEWORK_RETRY_MS = 5_000;

export class DDEVMCPServer {
  readonly server: McpServer;
  readonly accessLevel: AccessLevel;
  private readonly config: ServerConfig;
  private readonly tools: ToolDefinition[];
  private rootsCache?: Promise<string[]>;
  /** Project folders of the last workspace check. */
  private workspaceDirs?: string[];
  /** Registered tools that need a framework; enabled only when the workspace has it. */
  private readonly frameworkTools: { tool: ToolDefinition; handle: RegisteredTool }[] = [];
  private frameworkChain: Promise<void> = Promise.resolve();
  private markInitialized!: () => void;
  private readonly initialized = new Promise<void>((resolve) => {
    this.markInitialized = resolve;
  });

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
    this.server.server.setNotificationHandler("notifications/roots/list_changed", () => {
      this.rootsCache = undefined;
      this.refreshFrameworkTools();
    });
    this.server.server.oninitialized = () => {
      // The client's roots can only be asked for now.
      if (this.server.server.getClientCapabilities()?.roots) this.refreshFrameworkTools();
      this.markInitialized();
    };

    for (const tool of this.enabledTools()) {
      this.registerTool(tool);
    }
    this.registerResources();
    if (this.config.uiDir) this.registerUiResources(this.config.uiDir);
    this.refreshFrameworkTools();
  }

  /**
   * Re-check which framework tools fit the workspace project and enable or
   * disable them; the SDK tells the client via tools/list_changed. Runs one
   * after another, so the latest check wins.
   */
  refreshFrameworkTools(options: { retry?: boolean; knownDirs?: boolean } = {}): void {
    if (this.frameworkTools.length === 0) return;
    this.frameworkChain = this.frameworkChain.then(async () => {
      let laravelApps: LaravelInfo[];
      let hasNode: boolean;
      try {
        const dirs = options.knownDirs && this.workspaceDirs ? this.workspaceDirs : await this.workspaceDirectories();
        this.workspaceDirs = dirs;
        laravelApps = dirs.map((dir) => detectLaravel(dir)).filter((info): info is LaravelInfo => info !== null);
        hasNode = dirs.some((dir) => detectNodeApps(dir).length > 0);
      } catch (error) {
        // Keep the current tool list; try again once (e.g. DDEV was still starting).
        console.error(`Could not check the workspace for frameworks: ${error instanceof Error ? error.message : String(error)}`);
        if (options.retry !== false) setTimeout(() => this.refreshFrameworkTools({ retry: false }), FRAMEWORK_RETRY_MS).unref();
        return;
      }
      const packages = new Set(laravelApps.flatMap((info) => [...info.packages]));
      for (const { tool, handle } of this.frameworkTools) {
        const wanted =
          tool.requires?.framework === "node"
            ? hasNode
            : laravelApps.length > 0 && (!tool.requires?.package || packages.has(tool.requires.package));
        if (handle.enabled !== wanted) {
          if (wanted) handle.enable();
          else handle.disable();
        }
      }
    });
  }

  /** Resolves once the client is initialized and no framework check is pending (for tests). */
  async frameworkSettled(): Promise<void> {
    await this.initialized;
    let chain: Promise<void>;
    do {
      chain = this.frameworkChain;
      await chain;
    } while (chain !== this.frameworkChain);
  }

  /**
   * Project folders of the workspace: the single project, else the DDEV projects
   * in the client's roots, else the project around the server's directory.
   * If none of these exists, every DDEV project counts, so a client without
   * a workspace still gets the tools; each call then checks its target.
   */
  private async workspaceDirectories(): Promise<string[]> {
    let dirs: string[];
    if (this.config.defaultProjectName) {
      dirs = [await projectRoot({ name: this.config.defaultProjectName })];
    } else {
      dirs = await this.ddevRoots();
      if (dirs.length === 0) {
        const own = findDdevRoot(process.cwd());
        dirs = own ? [own] : (await listProjects()).map((p) => p.approot).filter((dir) => typeof dir === "string" && dir);
      }
    }
    return dirs;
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

    const config = {
      description: tool.description,
      // Strict: unknown fields (e.g. project_name in single-project mode) are rejected.
      inputSchema: z.object(shape).strict(),
      annotations: tool.annotations(this.accessLevel),
    };
    const callback = async (args: Record<string, unknown>): Promise<CallToolResult> => {
      const startedAt = Date.now();
      let project: ProjectTarget | undefined;
      let result: CallToolResult;
      try {
        project = await this.resolveTarget(args.project_name as string | undefined);
        // The tool list follows the workspace, but project_name can point elsewhere.
        const laravel =
          tool.requires?.framework === "laravel" ? await laravelForTarget(project, tool.requires.package) : undefined;
        const node = tool.requires?.framework === "node" ? await nodeForTarget(project) : undefined;
        result = await tool.handler(args, { accessLevel: this.accessLevel, project, laravel, node });
      } catch (error) {
        result = errorResult(error);
      } finally {
        // A write may have created a Laravel or Node app or added a package
        // (composer require, create-project, npm install). Re-reading the known folders needs no ddev call.
        if (this.accessLevel !== "read") this.refreshFrameworkTools({ knownDirs: true });
      }
      return this.withUiMeta(tool, result, startedAt, project);
    };

    const view = this.uiView(tool);
    const handle = view
      ? registerAppTool(this.server, tool.name, { ...config, _meta: { ui: { resourceUri: UI_VIEWS[view].uri } } }, callback)
      : this.server.registerTool(tool.name, config, callback);
    if (tool.requires) {
      handle.disable();
      this.frameworkTools.push({ tool, handle });
    }
  }

  /** The MCP Apps view of a tool, if the UI is enabled. */
  private uiView(tool: ToolDefinition): UiView | undefined {
    return this.config.uiDir ? tool.ui : undefined;
  }

  /**
   * Add what the tool's view needs (timing, outcome, the tool's own data) to
   * `_meta`, or drop UI data when the tool has no view. `content` is never touched.
   */
  private withUiMeta(tool: ToolDefinition, result: CallToolResult, startedAt: number, project?: ProjectTarget): CallToolResult {
    const { [UI_DATA_KEY]: data, ...otherMeta } = result._meta ?? {};
    if (!this.uiView(tool)) {
      if (data === undefined) return result;
      const { _meta: _dropped, ...rest } = result;
      return Object.keys(otherMeta).length > 0 ? { ...rest, _meta: otherMeta } : rest;
    }
    const finishedAt = Date.now();
    const uiData = {
      tool: tool.name,
      ok: result.isError !== true,
      finished_at: new Date(finishedAt).toISOString(),
      duration_ms: finishedAt - startedAt,
      project: project?.name ?? null,
      ...(data && typeof data === "object" ? data : {}),
    };
    return { ...result, _meta: { ...otherMeta, [UI_DATA_KEY]: uiData } };
  }

  /** One HTML resource per view (MCP Apps); the files come from the UI build. */
  private registerUiResources(dir: string): void {
    for (const view of Object.keys(UI_VIEWS) as UiView[]) {
      const { uri, title } = UI_VIEWS[view];
      registerAppResource(this.server, title, uri, { description: `${title} (MCP Apps view)`, mimeType: RESOURCE_MIME_TYPE }, () => ({
        contents: [{ uri, mimeType: RESOURCE_MIME_TYPE, text: readUiHtml(dir, view) }],
      }));
    }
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
