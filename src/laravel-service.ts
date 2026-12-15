import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { DdevCommandError, runInProject, type ProjectTarget } from "./ddev-command.js";
import { projectRoot } from "./project-service.js";
import { findDdevRoot } from "./project-roots.js";
import { resolveInsideProject } from "./project-paths.js";
import { InputError } from "./validation.js";
import { CONFIG_SCRIPT, ERROR_MARKER, RESULT_MARKER } from "./laravel-php.js";

export { ERROR_MARKER, RESULT_MARKER };

/** Where the project is mounted in the DDEV web container. */
const CONTAINER_ROOT = "/var/www/html";


export interface LaravelInfo {
  /** Host path of the DDEV project. */
  projectRoot: string;
  /** Host path of the Laravel app (project root or composer_root). */
  root: string;
  /** Path of the Laravel app inside the web container. */
  containerDir: string;
  /** Composer packages from require and require-dev. */
  packages: Set<string>;
}

interface ComposerJson {
  require?: Record<string, string>;
  "require-dev"?: Record<string, string>;
}

/**
 * `composer_root` from .ddev/config.yaml or its overrides (config.*.yaml,
 * read in name order, later files win, as DDEV merges them).
 */
function composerRoot(projectDir: string): string | undefined {
  const ddevDir = join(projectDir, ".ddev");
  let files: string[];
  try {
    files = readdirSync(ddevDir)
      .filter((f) => /^config\.[^/]+\.yaml$/.test(f))
      .sort();
  } catch {
    return undefined;
  }
  let value: string | undefined;
  for (const file of ["config.yaml", ...files]) {
    let config: string;
    try {
      config = readFileSync(join(ddevDir, file), "utf8");
    } catch {
      continue;
    }
    const match = /^composer_root:[ \t]*["']?([^"'#\r\n]*?)["']?[ \t]*(?:#.*)?$/m.exec(config);
    if (match) value = match[1].trim() || undefined;
  }
  return value;
}

/**
 * Laravel details of a DDEV project, read from the host file system, or null
 * if it is not a Laravel app (`artisan` plus laravel/framework in require).
 * Never throws.
 */
export function detectLaravel(projectDir: string): LaravelInfo | null {
  try {
    let root = projectDir;
    let containerDir = CONTAINER_ROOT;
    const sub = composerRoot(projectDir);
    if (sub) {
      // Resolved with realpath and kept inside the project (no `..`, no symlink out).
      root = resolveInsideProject(projectDir, sub);
      if (!statSync(root).isDirectory()) return null;
      const rel = relative(resolveInsideProject(projectDir, "."), root);
      if (rel) containerDir = `${CONTAINER_ROOT}/${rel.split(sep).join("/")}`;
    }
    if (!existsSync(join(root, "artisan"))) return null;
    const composer = JSON.parse(readFileSync(join(root, "composer.json"), "utf8")) as ComposerJson;
    if (!composer.require?.["laravel/framework"]) return null;

    return {
      projectRoot: projectDir,
      root,
      containerDir,
      packages: new Set([...Object.keys(composer.require ?? {}), ...Object.keys(composer["require-dev"] ?? {})]),
    };
  } catch {
    return null;
  }
}

/** Host directory of the DDEV project a target points at. */
export function targetProjectDir(target: ProjectTarget): Promise<string> {
  if (target.name) return projectRoot(target);
  const dir = findDdevRoot(target.cwd ?? process.cwd());
  if (!dir) return Promise.reject(new InputError("No DDEV project found; pass project_name"));
  return Promise.resolve(dir);
}

/** Laravel details of the targeted project; throws if it is not a Laravel app. */
export async function laravelForTarget(target: ProjectTarget, requiredPackage?: string): Promise<LaravelInfo> {
  const dir = await targetProjectDir(target);
  const info = detectLaravel(dir);
  const label = target.name ?? dir;
  if (!info) {
    throw new InputError(
      `Project '${label}' is not a Laravel project (needs an artisan file and laravel/framework in composer.json)`
    );
  }
  if (requiredPackage && !info.packages.has(requiredPackage)) {
    throw new InputError(`Project '${label}' does not have ${requiredPackage} installed`);
  }
  return info;
}

export interface LaravelRunOptions {
  /** Write calls run DDEV hooks; read calls skip them. */
  write?: boolean;
  timeoutMs?: number;
  /** Keep stdout in the error message when the command fails. */
  fullOutputOnError?: boolean;
}

/** Run a command (argv, no shell) in the Laravel app's directory in the web container. */
export function runInApp(
  target: ProjectTarget,
  info: LaravelInfo,
  command: string[],
  options: LaravelRunOptions = {}
): Promise<string> {
  return runInProject(target, ["exec", "--raw", "-d", info.containerDir, "--", ...command], {
    skipHooks: !options.write,
    timeoutMs: options.timeoutMs,
    fullOutputOnError: options.fullOutputOnError,
  });
}

/**
 * Run `php artisan <command> --no-interaction --no-ansi <rest>` in the web
 * container. The global flags go after the command name: `artisan test`
 * hands everything after argv[1] to PHPUnit and expects argv[1] to be
 * `test`, so it gets no global flags at all.
 */
export function runArtisan(
  target: ProjectTarget,
  info: LaravelInfo,
  args: string[],
  options: LaravelRunOptions = {}
): Promise<string> {
  const [command, ...rest] = args;
  const flags = command === "test" ? [] : ["--no-interaction", "--no-ansi"];
  return runInApp(target, info, ["php", "artisan", command, ...flags, ...rest], options);
}

/**
 * Run a fixed PHP snippet with `php -r`. User input only travels as
 * `scriptArgs` ($argv[1..]), never as part of the code. `prefix` goes before
 * `php` (e.g. a `timeout` command).
 */
export function runLaravelPhp(
  target: ProjectTarget,
  info: LaravelInfo,
  script: string,
  scriptArgs: string[],
  options: LaravelRunOptions & { prefix?: string[] } = {}
): Promise<string> {
  return runInApp(target, info, [...(options.prefix ?? []), "php", "-r", script, "--", ...scriptArgs], options);
}

/**
 * Split snippet output at the result marker. Text before it is what the app
 * or the user's code printed. An error marker turns into an exception.
 */
export function splitMarked(output: string): { printed: string; result: string } {
  // The result may contain anything (config values, recorded requests), so
  // markers are only looked for before it: a value cannot fake an error.
  const index = output.indexOf(RESULT_MARKER);
  const before = index < 0 ? output : output.slice(0, index);
  const error = before.indexOf(ERROR_MARKER);
  if (error >= 0) {
    const printed = before.slice(0, error).trim();
    const message = before.slice(error + ERROR_MARKER.length).trim();
    throw new DdevCommandError(printed ? `${message}\n\nOutput before the error:\n${printed}` : message);
  }
  if (index < 0) throw new DdevCommandError(`Unexpected output from PHP: ${truncate(output.trim(), 500)}`);
  return { printed: before.trim(), result: output.slice(index + RESULT_MARKER.length).trim() };
}

/** Parse artisan JSON output; tolerates warnings printed before the JSON. */
export function parseArtisanJson(output: string): unknown {
  const text = output.trim();
  try {
    return JSON.parse(text);
  } catch {
    // Look for the first line that starts the JSON document.
  }
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trimStart();
    if (!line.startsWith("{") && !line.startsWith("[")) continue;
    try {
      return JSON.parse(lines.slice(i).join("\n"));
    } catch {
      // Not the start of the JSON document.
    }
  }
  throw new DdevCommandError(`Artisan did not return JSON: ${truncate(text, 500)}`);
}

/** Shorten text to `max` characters, keeping its start (or its end for logs and test output). */
export function truncate(text: string, max: number, keep: "head" | "tail" = "head"): string {
  if (text.length <= max) return text;
  const dropped = text.length - max;
  return keep === "head"
    ? `${text.slice(0, max)}\n… [truncated ${dropped} characters]`
    : `[truncated ${dropped} characters] …\n${text.slice(-max)}`;
}

/** Names of the artisan commands the app has (`list --format=json`). */
export async function artisanCommands(target: ProjectTarget, info: LaravelInfo): Promise<Set<string>> {
  const data = parseArtisanJson(await runArtisan(target, info, ["list", "--format=json"])) as {
    commands?: { name?: unknown }[];
  };
  return new Set((data.commands ?? []).map((c) => c.name).filter((name): name is string => typeof name === "string"));
}

/** Database drivers DDEV snapshots cover. */
const SNAPSHOT_DRIVERS = new Set(["mysql", "mariadb", "pgsql"]);
/** Host names of DDEV's database service as seen from the web container. */
const DDEV_DB_HOSTS = new Set(["db", "ddev-db"]);

interface DatabaseConfig {
  default?: string;
  connections?: Record<string, { driver?: unknown; host?: unknown }>;
}

/**
 * Before a destructive database action: make sure the DDEV snapshot covers
 * the connection that is about to change (DDEV's database service with a
 * MySQL/MariaDB/PostgreSQL driver), so the safety snapshot is a real way back.
 */
export async function assertSnapshotCoversDatabase(
  target: ProjectTarget,
  info: LaravelInfo,
  connection?: string
): Promise<void> {
  const output = await runLaravelPhp(target, info, CONFIG_SCRIPT, ["database"]);
  const config = JSON.parse(splitMarked(output).result) as DatabaseConfig;
  const name = connection ?? config.default ?? "";
  const settings = config.connections?.[name];
  const driver = typeof settings?.driver === "string" ? settings.driver : "unknown";
  const host = typeof settings?.host === "string" ? settings.host : "";
  if (!settings || !SNAPSHOT_DRIVERS.has(driver) || !DDEV_DB_HOSTS.has(host)) {
    throw new InputError(
      `The connection '${name}' (driver '${driver}', host '${host || "none"}') is not DDEV's database, ` +
        "so a DDEV snapshot would not cover it. Back it up yourself and pass skip_snapshot: true to go ahead."
    );
  }
}
