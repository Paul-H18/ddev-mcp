import { execFile } from "node:child_process";
import { assertProjectName } from "./validation.js";

export class DdevCommandError extends Error {
  /** Set when ddev ran and exited non-zero (not for timeouts or a missing binary). */
  readonly result?: FailedRun;

  constructor(message: string, result?: FailedRun) {
    super(message);
    this.name = "DdevCommandError";
    this.result = result;
  }
}

/** Output of a call that exited non-zero; `ddev exec` passes on the command's exit code. */
export interface FailedRun extends RunResult {
  exitCode: number;
}

export interface RunOptions {
  cwd?: string;
  timeoutMs?: number;
  /**
   * Skip DDEV hooks from .ddev/config.yaml (`--skip-hooks`). Set for calls
   * that only read: hooks may run commands, even on the host (exec-host).
   */
  skipHooks?: boolean;
  /**
   * On failure, put stdout and stderr into the error message (for tools whose
   * report is on stdout even when they exit non-zero, e.g. test runners).
   */
  fullOutputOnError?: boolean;
}

export interface RunResult {
  stdout: string;
  stderr: string;
}

const DEFAULT_TIMEOUT_MS = 120_000;
const MAX_BUFFER = 20 * 1024 * 1024;
// eslint-disable-next-line no-control-regex
const ANSI_ESCAPES = /\u001b\[[0-9;]*m/g;

function clean(text: string | undefined): string {
  return (text ?? "").replace(ANSI_ESCAPES, "").trim();
}

/**
 * Run the ddev CLI with an argument array. Never uses a shell on the host:
 * every element of `args` reaches ddev as exactly one argument.
 */
export async function runDdev(args: string[], options: RunOptions = {}): Promise<string> {
  return (await runDdevFull(args, options)).stdout;
}

/** Like runDdev, but also returns stderr (e.g. for `ddev logs`, which uses both). */
export function runDdevFull(args: string[], options: RunOptions = {}): Promise<RunResult> {
  const argv = options.skipHooks ? ["--skip-hooks", ...args] : args;
  return new Promise((resolve, reject) => {
    execFile(
      "ddev",
      argv,
      {
        cwd: options.cwd,
        // Explicit env so PATH changes made at runtime (e.g. in tests) apply.
        env: process.env,
        encoding: "utf8",
        maxBuffer: MAX_BUFFER,
        timeout: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
        shell: false,
        windowsHide: true,
      },
      (error, stdout, stderr) => {
        if (error) {
          const detail =
            (options.fullOutputOnError ? [clean(stdout), clean(stderr)].filter(Boolean).join("\n") : "") ||
            clean(stderr) ||
            clean(stdout) ||
            (error.killed ? `timed out after ${options.timeoutMs ?? DEFAULT_TIMEOUT_MS} ms` : error.message);
          const failed = typeof error.code === "number" && !error.killed ? { exitCode: error.code, stdout, stderr } : undefined;
          reject(new DdevCommandError(`ddev ${args[0] ?? ""} failed: ${detail}`, failed));
          return;
        }
        resolve({ stdout, stderr });
      }
    );
  });
}

/**
 * Parse `ddev ... -j` output and return its `raw` payload. With -j, ddev also
 * prints its log messages as JSON lines, so pick the line that carries `raw`.
 */
export function parseDdevJson(output: string): unknown {
  for (const line of output.trim().split("\n").reverse()) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("{")) continue;
    try {
      const data = JSON.parse(trimmed) as { raw?: unknown };
      if (data.raw !== undefined) return data.raw;
    } catch {
      // Not a JSON line; keep looking.
    }
  }
  throw new DdevCommandError(`Unexpected ddev output: ${clean(output).slice(0, 200)}`);
}

/**
 * Resolve the project root for a project name. Without a name, ddev uses the
 * current working directory, so `undefined` is returned.
 */
export async function resolveProjectRoot(projectName?: string): Promise<string | undefined> {
  if (!projectName) return undefined;
  assertProjectName(projectName);
  let raw: { approot?: string };
  try {
    raw = parseDdevJson(await runDdev(["describe", "-j", projectName], { timeoutMs: 30_000, skipHooks: true })) as {
      approot?: string;
    };
  } catch (error) {
    throw new DdevCommandError(
      `Project '${projectName}' not found or not accessible: ${error instanceof Error ? error.message : String(error)}`
    );
  }
  if (!raw.approot) {
    throw new DdevCommandError(`Project '${projectName}' has no app root`);
  }
  return raw.approot;
}

/**
 * Which project a call targets: a project name (resolved via `ddev describe`)
 * or a directory inside a project. With neither, ddev uses the server's cwd.
 */
export interface ProjectTarget {
  name?: string;
  cwd?: string;
}

/** Working directory for a target: the project root for a name, else `cwd`. */
export function targetCwd(target: ProjectTarget = {}): Promise<string | undefined> {
  if (target.name) return resolveProjectRoot(target.name);
  return Promise.resolve(target.cwd);
}

/** Run a ddev command inside the targeted project. */
export async function runInProject(
  target: ProjectTarget,
  args: string[],
  options: Omit<RunOptions, "cwd"> = {}
): Promise<string> {
  return runDdev(args, { ...options, cwd: await targetCwd(target) });
}
