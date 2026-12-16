import { DdevCommandError, parseDdevJson, runDdev, type ProjectTarget } from "./ddev-command.js";
import { findDdevRoot } from "./project-roots.js";
import { InputError, assertProjectName } from "./validation.js";

export interface DDEVProject {
  name: string;
  status: string;
  running: boolean;
  type: string;
  primary_url: string;
  shortroot: string;
  approot: string;
  database?: {
    type?: string;
  };
  [key: string]: unknown;
}

type RawProject = Record<string, unknown> & {
  name?: string;
  status?: string;
  type?: string;
  primary_url?: string;
  shortroot?: string;
  approot?: string;
  database_type?: string;
  dbinfo?: { database_type?: string };
};

export async function getProjectStatus(target: ProjectTarget = {}): Promise<DDEVProject | null> {
  const projectName = target.name;
  const args = ["describe", "-j"];
  if (projectName) args.push(assertProjectName(projectName));

  let raw: RawProject;
  try {
    // With a name, ddev ignores the cwd; without one, the cwd selects the project.
    const cwd = projectName ? undefined : target.cwd;
    raw = parseDdevJson(await runDdev(args, { cwd, timeoutMs: 30_000, skipHooks: true })) as RawProject;
  } catch {
    return null;
  }

  return {
    ...raw,
    name: raw.name || (projectName ?? "current"),
    status: raw.status || "unknown",
    running: raw.status === "running",
    type: raw.type || "unknown",
    primary_url: raw.primary_url || "N/A",
    shortroot: raw.shortroot || raw.approot || "N/A",
    approot: raw.approot || "N/A",
    database: {
      type: raw.database_type || raw.dbinfo?.database_type || "mysql",
    },
  };
}

/** Absolute project root of a target, via `ddev describe`. */
export async function projectRoot(target: ProjectTarget): Promise<string> {
  const status = await getProjectStatus(target);
  if (!status || !status.approot || status.approot === "N/A") {
    throw new DdevCommandError(`DDEV project not found: ${target.name ?? target.cwd ?? "current"}`);
  }
  return status.approot;
}

/** Host directory of the DDEV project a target points at. */
export function targetProjectDir(target: ProjectTarget): Promise<string> {
  if (target.name) return projectRoot(target);
  const dir = findDdevRoot(target.cwd ?? process.cwd());
  if (!dir) return Promise.reject(new InputError("No DDEV project found; pass project_name"));
  return Promise.resolve(dir);
}

export async function listProjects(): Promise<DDEVProject[]> {
  const raw = parseDdevJson(await runDdev(["list", "-j"], { timeoutMs: 30_000, skipHooks: true }));
  return Array.isArray(raw) ? (raw as DDEVProject[]) : [];
}
