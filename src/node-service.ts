import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { DdevCommandError, runDdevFull, type ProjectTarget } from "./ddev-command.js";
import { CONTAINER_ROOT, resolveInsideProject } from "./project-paths.js";
import { getProjectStatus, targetProjectDir, type DDEVProject } from "./project-service.js";
import { truncate } from "./text.js";
import { InputError } from "./validation.js";

/** In the order they are looked for: a Nuxt app also has vue, a Next app also has react. */
export const NODE_FRAMEWORKS = ["nuxt", "next", "react", "vite"] as const;
export type NodeFramework = (typeof NODE_FRAMEWORKS)[number];

export type PackageManager = "npm" | "pnpm" | "yarn" | "bun";

/** Lockfiles in the order they are looked for. */
const LOCKFILES: [string, PackageManager][] = [
  ["pnpm-lock.yaml", "pnpm"],
  ["yarn.lock", "yarn"],
  ["bun.lock", "bun"],
  ["bun.lockb", "bun"],
  ["package-lock.json", "npm"],
  ["npm-shrinkwrap.json", "npm"],
];

/** Subfolders are searched this deep for a package.json (apps/web, frontend). */
const MAX_DEPTH = 2;
const SKIPPED_FOLDERS = new Set(["node_modules", "vendor", "dist", "build", "out", "public", "storage", "coverage", "cache", "tmp"]);

export interface NodeApp {
  /** Host path of the DDEV project. */
  projectRoot: string;
  /** Host path of the app (the folder of its package.json). */
  root: string;
  /** The same folder relative to the project root; "." for the root itself. */
  dir: string;
  /** The same folder inside the web container. */
  containerDir: string;
  framework: NodeFramework;
  packageManager: PackageManager;
  /** Why this package manager: the packageManager field, a lockfile or "default". */
  packageManagerSource: string;
  name?: string;
  scripts: Record<string, string>;
  dependencies: Record<string, string>;
  devDependencies: Record<string, string>;
  /** engines.node from package.json. */
  nodeEngine?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Only the string values of an object (package.json is project input). */
function stringMap(value: unknown): Record<string, string> {
  if (!isRecord(value)) return {};
  return Object.fromEntries(Object.entries(value).filter((e): e is [string, string] => typeof e[1] === "string"));
}

function readJson(path: string): Record<string, unknown> | null {
  try {
    const data: unknown = JSON.parse(readFileSync(path, "utf8"));
    return isRecord(data) ? data : null;
  } catch {
    return null;
  }
}

/** `dir` and its parents up to and including `top`. */
function upwards(dir: string, top: string): string[] {
  const dirs = [dir];
  let current = dir;
  while (current !== top && dirname(current) !== current) {
    current = dirname(current);
    dirs.push(current);
  }
  return dirs;
}

/**
 * The packageManager field wins over a lockfile; both are looked up from the
 * app to the project root, so an app in a monorepo finds the root's.
 */
function detectPackageManager(dir: string, top: string): { packageManager: PackageManager; packageManagerSource: string } {
  for (const folder of upwards(dir, top)) {
    const field = readJson(join(folder, "package.json"))?.packageManager;
    const name = typeof field === "string" ? /^(npm|pnpm|yarn|bun)@/.exec(field)?.[1] : undefined;
    if (name) return { packageManager: name as PackageManager, packageManagerSource: `packageManager: ${field as string}` };
    const lockfile = LOCKFILES.find(([file]) => existsSync(join(folder, file)));
    if (lockfile) return { packageManager: lockfile[1], packageManagerSource: lockfile[0] };
  }
  return { packageManager: "npm", packageManagerSource: "default (no lockfile)" };
}

/** The Node app in exactly this folder, or null if its package.json has none of the frameworks. */
function appAt(projectRoot: string, root: string): NodeApp | null {
  const pkg = readJson(join(root, "package.json"));
  if (!pkg) return null;
  const dependencies = stringMap(pkg.dependencies);
  const devDependencies = stringMap(pkg.devDependencies);
  const framework = NODE_FRAMEWORKS.find((name) => name in dependencies || name in devDependencies);
  if (!framework) return null;
  const rel = relative(projectRoot, root).split(sep).join("/");
  const engine = isRecord(pkg.engines) ? pkg.engines.node : undefined;
  return {
    projectRoot,
    root,
    dir: rel || ".",
    containerDir: rel ? `${CONTAINER_ROOT}/${rel}` : CONTAINER_ROOT,
    framework,
    ...detectPackageManager(root, projectRoot),
    name: typeof pkg.name === "string" ? pkg.name : undefined,
    scripts: stringMap(pkg.scripts),
    dependencies,
    devDependencies,
    nodeEngine: typeof engine === "string" ? engine : undefined,
  };
}

/**
 * Node apps of a DDEV project: the project root first, then subfolders up to
 * two levels deep. Symlinked folders are not followed. Reads the host file
 * system only and never throws.
 */
export function detectNodeApps(projectDir: string): NodeApp[] {
  const apps: NodeApp[] = [];
  const visit = (dir: string, depth: number) => {
    const app = appAt(projectDir, dir);
    if (app) apps.push(app);
    if (depth === MAX_DEPTH) return;
    let names: string[];
    try {
      names = readdirSync(dir, { withFileTypes: true })
        .filter((e) => e.isDirectory() && !e.name.startsWith(".") && !SKIPPED_FOLDERS.has(e.name))
        .map((e) => e.name)
        .sort();
    } catch {
      return;
    }
    for (const name of names) visit(join(dir, name), depth + 1);
  };
  visit(projectDir, 0);
  return apps;
}

/** Node apps of the targeted project; throws if it has none. */
export async function nodeForTarget(target: ProjectTarget): Promise<NodeApp[]> {
  const dir = await targetProjectDir(target);
  const apps = detectNodeApps(dir);
  if (apps.length === 0) {
    throw new InputError(
      `Project '${target.name ?? dir}' has no Node frontend (needs a package.json with next, nuxt, react or vite, in the project root or up to ${MAX_DEPTH} folders below)`
    );
  }
  return apps;
}

/** The app in `appDir`; without it the one in the project root, else the only one. */
export function selectNodeApp(apps: NodeApp[], appDir?: string): NodeApp {
  const list = apps.map((app) => app.dir).join(", ");
  if (appDir === undefined) {
    if (apps[0].dir === "." || apps.length === 1) return apps[0];
    throw new InputError(`The project has several Node apps (${list}). Pass app_dir to choose one.`);
  }
  // realpath: no `..`, no absolute path, no symlink out of the project.
  const { projectRoot } = apps[0];
  const realRoot = resolveInsideProject(projectRoot, ".");
  const rel = relative(realRoot, resolveInsideProject(projectRoot, appDir));
  const app = appAt(projectRoot, join(projectRoot, rel));
  if (!app) throw new InputError(`No Node app in '${appDir}'. Found: ${list}`);
  return app;
}

/** Container path of an installed binary (node_modules/.bin of the app or a parent folder in the project). */
export function findBin(app: NodeApp, name: string): string | undefined {
  for (const dir of upwards(app.root, app.projectRoot)) {
    if (existsSync(join(dir, "node_modules", ".bin", name))) {
      const rel = relative(app.projectRoot, dir).split(sep).join("/");
      return [CONTAINER_ROOT, rel, "node_modules/.bin", name].filter(Boolean).join("/");
    }
  }
  return undefined;
}

/** Installed version of a package, or undefined if node_modules does not have it. */
export function installedVersion(app: NodeApp, name: string): string | undefined {
  for (const dir of upwards(app.root, app.projectRoot)) {
    const version = readJson(join(dir, "node_modules", name, "package.json"))?.version;
    if (typeof version === "string") return version;
  }
  return undefined;
}

/** Paths given relative to the app, checked and normalised for use in the container. */
export function pathsInApp(app: NodeApp, paths: string[]): string[] {
  const realRoot = resolveInsideProject(app.root, ".");
  return paths.map((path) => {
    const rel = relative(realRoot, resolveInsideProject(app.root, path)).split(sep).join("/");
    // "./" keeps a file name like "--fix" from being read as an option.
    return rel === "" ? "." : `./${rel}`;
  });
}

/** Is there a file or folder at this path below the app? */
export function existsInApp(app: NodeApp, path: string, kind: "file" | "dir" = "file"): boolean {
  try {
    const stat = statSync(join(app.root, path));
    return kind === "dir" ? stat.isDirectory() : stat.isFile();
  } catch {
    return false;
  }
}

/** Body of a package.json script; throws with the list of scripts if it does not exist. */
export function scriptBody(app: NodeApp, script: string): string {
  if (!Object.hasOwn(app.scripts, script) || script.startsWith("-")) {
    const names = Object.keys(app.scripts).join(", ") || "none";
    throw new InputError(`No script '${script}' in ${app.dir === "." ? "" : `${app.dir}/`}package.json. Scripts: ${names}`);
  }
  return app.scripts[script];
}

/** Command line for a package.json script. Only npm needs `--` before the script's arguments. */
export function scriptCommand(app: NodeApp, script: string, args: string[] = []): string[] {
  scriptBody(app, script);
  const separator = app.packageManager === "npm" && args.length > 0 ? ["--"] : [];
  return [app.packageManager, "run", script, ...separator, ...args];
}

export type DevServerKind = "next" | "nuxt" | "vite";

/** Which dev server a script starts, if any (`next dev`, `nuxt dev`, `vite`). */
export function devServerKind(script: string): DevServerKind | undefined {
  if (/(?<![\w-])next\s+dev(?![\w-])/.test(script)) return "next";
  if (/(?<![\w-])(?:nuxt|nuxi)\s+dev(?![\w-])/.test(script)) return "nuxt";
  // As a command of its own: not vitest, vite.config.ts, node_modules/.vite or `vite build`.
  if (/(?:^|[\s;&|("']|\.bin\/)vite(?![\w./-])(?!\s+(?:build|preview|optimize)(?![\w-]))/.test(script)) return "vite";
  return undefined;
}

export interface NodeRunOptions {
  /** Write calls run DDEV hooks; read calls skip them. */
  write?: boolean;
  timeoutSeconds?: number;
  /** The caller has already checked that the project runs. */
  checked?: boolean;
}

export interface NodeRunResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

// eslint-disable-next-line no-control-regex -- matching ANSI escape codes is the point
const ANSI = /\u001b\[[0-9;?]*[A-Za-z]/g;
/** What ddev itself prints after a failed command. */
const DDEV_FAILURE = /Failed to execute command `[\s\S]*`: exit status \d+\s*$/;

/** Status of the running project; throws if it is stopped, because `ddev exec` would start it as a side effect. */
export async function assertRunning(app: NodeApp): Promise<DDEVProject> {
  const status = await getProjectStatus({ cwd: app.projectRoot });
  if (!status) throw new DdevCommandError(`Could not read the status of the DDEV project in ${app.projectRoot}`);
  if (!status.running) {
    throw new InputError(`Project '${status.name}' is not running (${status.status}). Start it with ddev_start_project first.`);
  }
  return status;
}

/**
 * Run a command (argv, no shell) in the app's folder in the web container. A
 * non-zero exit code is a result here, because linters and compilers report
 * findings that way. The time limit applies inside the container, so nothing
 * keeps running after it.
 */
export async function runInNodeApp(app: NodeApp, command: string[], options: NodeRunOptions = {}): Promise<NodeRunResult> {
  if (!options.checked) await assertRunning(app);
  const limit = options.timeoutSeconds ?? 120;
  const startedAt = Date.now();
  let result: NodeRunResult;
  try {
    const output = await runDdevFull(
      ["exec", "--raw", "-d", app.containerDir, "--", "timeout", "-k", "10", String(limit), ...command],
      { cwd: app.projectRoot, skipHooks: !options.write, timeoutMs: (limit + 30) * 1000 }
    );
    result = { exitCode: 0, ...output };
  } catch (error) {
    if (!(error instanceof DdevCommandError) || !error.result) throw error;
    result = { ...error.result };
  }
  // 124 is the time limit; 137 is SIGKILL, from `timeout -k` after the limit or from elsewhere before it.
  if (result.exitCode === 124 || result.exitCode === 137) {
    const seconds = (Date.now() - startedAt) / 1000;
    const reason =
      result.exitCode === 137 && seconds < limit
        ? `was killed after ${seconds.toFixed(1)} s (SIGKILL), probably because the container ran out of memory.`
        : `did not finish within ${limit} s and was stopped.`;
    const tail = [result.stdout, result.stderr].join("\n").replace(ANSI, "").replace(DDEV_FAILURE, "").trim().slice(-2000);
    throw new DdevCommandError(`'${command.join(" ").slice(0, 200)}' ${reason}${tail ? `\n\n${tail}` : ""}`);
  }
  return {
    exitCode: result.exitCode,
    stdout: result.stdout.replace(ANSI, ""),
    stderr: result.stderr.replace(ANSI, "").replace(DDEV_FAILURE, "").trim(),
  };
}

/** stdout and stderr of a command as one text. */
export function combinedOutput(result: NodeRunResult): string {
  return [result.stdout.trim(), result.stderr.trim()].filter(Boolean).join("\n");
}

/**
 * Run a command that changes the project and return it with the end of its
 * output. A non-zero exit code is an error that carries the same output.
 */
export async function runAndReport(app: NodeApp, command: string[], timeoutSeconds: number, maxOutput = 10_000): Promise<string> {
  const result = await runInNodeApp(app, command, { write: true, timeoutSeconds });
  const output = truncate(combinedOutput(result), maxOutput, "tail");
  if (result.exitCode !== 0) {
    throw new DdevCommandError(`${command.join(" ")} failed (exit status ${result.exitCode}):\n\n${output}`);
  }
  return `${command.join(" ")}\n\n${output || "(no output)"}`;
}
