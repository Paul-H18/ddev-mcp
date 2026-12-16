import { z } from "zod";
import type { CallToolResult, ToolAnnotations } from "@modelcontextprotocol/server";
import type { AccessLevel } from "./access-policy.js";
import type { ProjectTarget } from "./ddev-command.js";
import type { LaravelInfo } from "./laravel-service.js";
import { selectNodeApp, type NodeApp } from "./node-service.js";
import { UI_DATA_KEY, type UiView } from "./ui-contract.js";

export interface ServerConfig {
  defaultProjectName?: string;
  allowWriteOperations?: boolean;
  /** Includes write access. */
  allowDestructiveOperations?: boolean;
  allowedCommands?: string[];
  /** Folder with the built MCP Apps views (dist/ui). Without it no UI is offered. */
  uiDir?: string;
}

/** What a tool handler gets besides its arguments. */
export interface ToolContext {
  accessLevel: AccessLevel;
  /** The resolved project; use this instead of the raw `project_name` argument. */
  project: ProjectTarget;
  /** Set for tools that require Laravel: the checked target project. */
  laravel?: LaravelInfo;
  /** Set for tools that require Node: the apps found in the target project (at least one). */
  node?: NodeApp[];
}

/** Framework a tool needs; the tool is only offered in matching projects. */
export interface ToolRequirement {
  framework: "laravel" | "node";
  /** Laravel only: Composer package that must also be installed, e.g. laravel/horizon. */
  package?: string;
}

export interface ToolDefinition<Shape extends z.ZodRawShape = z.ZodRawShape> {
  name: string;
  description: string;
  inputSchema: Shape;
  /** Lowest access level at which the tool is offered. */
  access: AccessLevel;
  /** MCP annotations, which may depend on the active access level. */
  annotations(level: AccessLevel): ToolAnnotations;
  /** Only offered (and callable) in projects that meet this requirement. */
  requires?: ToolRequirement;
  /** MCP Apps view shown with the result in clients that support it; the text result stays the same. */
  ui?: UiView;
  // Method syntax on purpose: lets specific tools be stored as ToolDefinition<ZodRawShape>.
  handler(args: z.infer<z.ZodObject<Shape>>, context: ToolContext): Promise<CallToolResult>;
}

/** Shared schema field for tools that act on a project. */
export const projectNameField = z
  .string()
  .optional()
  .describe("Name of the DDEV project (defaults to the project of the client's workspace or the server's directory)");

/** Requirement of the Laravel tools. */
export const LARAVEL: ToolRequirement = { framework: "laravel" };

/** Requirement of the Node tools. */
export const NODE: ToolRequirement = { framework: "node" };

/** Shared schema field for Node tools. */
export const appDirField = z
  .string()
  .max(300)
  .optional()
  .describe("Folder of the Node app relative to the project root, e.g. frontend (default: the project root, else the only app found)");

export function defineTool<Shape extends z.ZodRawShape>(def: ToolDefinition<Shape>): ToolDefinition<Shape> {
  return def;
}

/** Only reads local state; repeated calls change nothing. */
export const READ_ONLY: ToolAnnotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};

/** Can change or delete existing data in the local project. */
export const MODIFYING: ToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: false,
  openWorldHint: false,
};

/** Adds something new (a file, a snapshot) but changes or deletes nothing. */
export const ADDITIVE: ToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
};

/** For tools that only read in read mode and may modify above it. */
export function readOnlyInReadMode(level: AccessLevel): ToolAnnotations {
  return level === "read" ? READ_ONLY : MODIFYING;
}

/** The Laravel details the server checked before calling a Laravel tool. */
export function laravelOf(context: ToolContext): LaravelInfo {
  if (!context.laravel) throw new Error("Internal error: Laravel tool called without a checked Laravel project");
  return context.laravel;
}

/** The Node app a call is about: `app_dir` if given, else the project's main app. */
export function nodeOf(context: ToolContext, appDir?: string): NodeApp {
  if (!context.node) throw new Error("Internal error: Node tool called without a checked Node project");
  return selectNodeApp(context.node, appDir);
}

export function textResult(text: string): CallToolResult {
  return { content: [{ type: "text", text }] };
}

/** Attach data for the tool's UI. The text content stays exactly as it is. */
export function withUiData(result: CallToolResult, data: Record<string, unknown>): CallToolResult {
  return { ...result, _meta: { ...result._meta, [UI_DATA_KEY]: data } };
}

export function errorResult(error: unknown): CallToolResult {
  const message = error instanceof Error ? error.message : String(error);
  return { isError: true, content: [{ type: "text", text: message }] };
}
