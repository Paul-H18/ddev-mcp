import { readFileSync, readdirSync, type Dirent } from "node:fs";
import { join } from "node:path";
import { existsInApp, type NodeApp } from "./node-service.js";

export interface NodeRoute {
  /** URL path in file notation, e.g. /blog/[slug]. */
  path: string;
  kind: "page" | "api";
  /** Only for API routes, if the file says so. */
  methods?: string[];
  /** File relative to the app. */
  file: string;
}

const HTTP_METHODS = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"];
const IGNORED_FILE = /\.(?:d|test|spec|stories)\.[a-z]+$/;

/** Files below `dir` (relative to the app), without following symlinks. */
function filesBelow(app: NodeApp, dir: string): string[] {
  let entries: Dirent[];
  try {
    entries = readdirSync(join(app.root, dir), { withFileTypes: true });
  } catch {
    return [];
  }
  return entries.flatMap((entry) => {
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) return entry.name === "node_modules" ? [] : filesBelow(app, path);
    return entry.isFile() && !IGNORED_FILE.test(entry.name) ? [path] : [];
  });
}

function read(app: NodeApp, file: string): string {
  try {
    return readFileSync(join(app.root, file), "utf8");
  } catch {
    return "";
  }
}

const toPath = (segments: string[]): string => `/${segments.filter(Boolean).join("/")}`;
const isGroup = (segment: string): boolean => /^\([^.)][^)]*\)$/.test(segment);

/** HTTP methods a Next route handler exports. */
export function exportedMethods(source: string): string[] {
  const found = new Set<string>();
  for (const match of source.matchAll(/^\s*export\s+(?:async\s+)?(?:function\*?|const|let|var)\s+([A-Z]+)\b/gm)) found.add(match[1]);
  for (const match of source.matchAll(/^\s*export\s+(?:const|let|var)?\s*\{([^}]*)\}/gm)) {
    for (const name of match[1].split(",")) found.add(name.trim().split(/\s+as\s+|\s*:\s*/).pop() ?? "");
  }
  return HTTP_METHODS.filter((method) => found.has(method));
}

/** App Router: page.* and route.* files; groups and slots are not part of the URL. */
function nextAppRoutes(app: NodeApp, base: string): NodeRoute[] {
  return filesBelow(app, base).flatMap((file): NodeRoute[] => {
    const folders = file.slice(base.length + 1).split("/");
    const name = folders.pop() ?? "";
    const kind = /^page\.(?:tsx|ts|jsx|js|mdx|md)$/.test(name) ? "page" : /^route\.(?:ts|js|tsx|jsx)$/.test(name) ? "api" : undefined;
    // _private folders have no routes; (.)x folders only intercept other routes.
    if (!kind || folders.some((f) => f.startsWith("_") || /^\(\.{1,3}\)/.test(f))) return [];
    const path = toPath(folders.filter((f) => !isGroup(f) && !f.startsWith("@")).map((f) => f.replace(/^%5F/i, "_")));
    return [kind === "page" ? { path, kind, file } : { path, kind, methods: exportedMethods(read(app, file)), file }];
  });
}

/** Pages Router: every file is a route, except _app, _document and _error. */
function nextPagesRoutes(app: NodeApp, base: string): NodeRoute[] {
  return filesBelow(app, base).flatMap((file): NodeRoute[] => {
    const match = /^(.*)\.(?:tsx|ts|jsx|js|mdx|md)$/.exec(file.slice(base.length + 1));
    if (!match || /^_(?:app|document|error)$/.test(match[1])) return [];
    const segments = match[1].split("/");
    if (segments.at(-1) === "index") segments.pop();
    return [{ path: toPath(segments), kind: segments[0] === "api" ? "api" : "page", file }];
  });
}

function nuxtPageRoutes(app: NodeApp, base: string): NodeRoute[] {
  return filesBelow(app, base).flatMap((file): NodeRoute[] => {
    const match = /^(.*?)(?:\.(?:client|server))?\.(?:vue|tsx|ts|jsx|js|mjs)$/.exec(file.slice(base.length + 1));
    if (!match) return [];
    const segments = match[1].split("/").filter((s) => !isGroup(s));
    if (segments.at(-1) === "index") segments.pop();
    return [{ path: toPath(segments), kind: "page", file }];
  });
}

/** Nitro: server/api/** below /api, server/routes/** at the root; `.get.ts` fixes the method. */
function nuxtServerRoutes(app: NodeApp, base: string, prefix: string): NodeRoute[] {
  return filesBelow(app, base).flatMap((file): NodeRoute[] => {
    const match = /^(.*?)(?:\.(get|head|post|put|patch|delete|options))?(?:\.(?:dev|prod))?\.(?:ts|js|mjs|mts)$/.exec(file.slice(base.length + 1));
    if (!match) return [];
    const segments = [prefix, ...match[1].split("/").filter((s) => !isGroup(s))];
    if (segments.at(-1) === "index") segments.pop();
    return [{ path: toPath(segments), kind: "api", methods: match[2] ? [match[2].toUpperCase()] : [], file }];
  });
}

const firstDir = (app: NodeApp, dirs: string[]): string | undefined => dirs.find((dir) => existsInApp(app, dir, "dir"));

/** Next: the root folders win over src/, as in Next itself. */
export function nextRouters(app: NodeApp): { app?: string; pages?: string } {
  return { app: firstDir(app, ["app", "src/app"]), pages: firstDir(app, ["pages", "src/pages"]) };
}

/** `srcDir` from nuxt.config if set, else app/ (Nuxt 4) or the app root (Nuxt 3). */
export function nuxtSourceDirs(app: NodeApp): string[] {
  const set = /^\s*srcDir\s*:\s*["'](?:\.\/)?([\w./-]+?)\/?["']/m.exec(nuxtConfig(app))?.[1];
  return [...(set && !set.split("/").includes("..") ? [set] : []), "app", "."];
}

export function nuxtConfig(app: NodeApp): string {
  const file = ["nuxt.config.ts", "nuxt.config.js", "nuxt.config.mjs", "nuxt.config.mts"].find((f) => existsInApp(app, f));
  return file ? read(app, file) : "";
}

/** File-based routes of a Next or Nuxt app, sorted by path. */
export function fileRoutes(app: NodeApp): NodeRoute[] {
  const routes: NodeRoute[] = [];
  if (app.framework === "next") {
    const routers = nextRouters(app);
    if (routers.app) routes.push(...nextAppRoutes(app, routers.app));
    if (routers.pages) routes.push(...nextPagesRoutes(app, routers.pages));
  } else if (app.framework === "nuxt") {
    const inDir = (dir: string, sub: string) => (dir === "." ? sub : `${dir}/${sub}`);
    const pages = firstDir(app, nuxtSourceDirs(app).map((dir) => inDir(dir, "pages")));
    if (pages) routes.push(...nuxtPageRoutes(app, pages));
    const server = firstDir(app, ["server", ...nuxtSourceDirs(app).map((dir) => inDir(dir, "server"))]);
    if (server) routes.push(...nuxtServerRoutes(app, `${server}/api`, "api"), ...nuxtServerRoutes(app, `${server}/routes`, ""));
  }
  return routes.sort((a, b) => (a.path === b.path ? (a.file < b.file ? -1 : 1) : a.path < b.path ? -1 : 1));
}

/**
 * Names in the `modules` array of nuxt.config: plain strings and the first
 * entry of ["name", options]. Read as text, so computed modules are missed.
 */
export function nuxtModules(config: string): string[] {
  const start = /^\s*modules\s*:\s*\[/m.exec(config);
  if (!start) return [];
  const names: string[] = [];
  let depth = 1; // Open [ and {, counting the array itself.
  let expectName = true;
  let i = start.index + start[0].length;
  while (i < config.length && depth > 0) {
    const ch = config[i];
    if (config.startsWith("//", i)) {
      const end = config.indexOf("\n", i);
      i = end < 0 ? config.length : end;
    } else if (config.startsWith("/*", i)) {
      const end = config.indexOf("*/", i);
      i = end < 0 ? config.length : end + 1;
    } else if (ch === '"' || ch === "'" || ch === "`") {
      let end = i + 1;
      while (end < config.length && config[end] !== ch) end += config[end] === "\\" ? 2 : 1;
      if (expectName) names.push(config.slice(i + 1, end));
      expectName = false;
      i = end;
    } else if (ch === "[") {
      depth++;
      expectName = depth === 2;
    } else if (ch === "{" || ch === "(") {
      depth++;
      expectName = false;
    } else if (ch === "]" || ch === "}" || ch === ")") {
      depth--;
    } else if (ch === ",") {
      expectName = depth === 1;
    }
    i++;
  }
  return names;
}
