import { parseDdevJson, runInProject, DdevCommandError, type ProjectTarget } from "./ddev-command.js";
import { assertSnapshotName } from "./validation.js";

const LONG_TIMEOUT_MS = 600_000;

/** Compact local timestamp for file and snapshot names, e.g. 20261215-231500. */
export function timestamp(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return (
    `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-` +
    `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
  );
}

/** Create a database snapshot. Returns ddev's output. */
export function createSnapshot(target: ProjectTarget, name?: string): Promise<string> {
  const args = ["snapshot"];
  if (name) args.push("--name", assertSnapshotName(name));
  return runInProject(target, args, { timeoutMs: LONG_TIMEOUT_MS });
}

export interface SnapshotInfo {
  name: string;
  created?: string;
}

/** Snapshots of the project as ddev reports them. */
export async function listSnapshots(target: ProjectTarget): Promise<SnapshotInfo[]> {
  const output = await runInProject(target, ["snapshot", "--list", "-j"], { timeoutMs: 60_000, skipHooks: true });
  const raw = parseDdevJson(output) as Record<string, unknown> | null;
  const entries = Object.values(raw ?? {}).flatMap((value) => (Array.isArray(value) ? (value as unknown[]) : []));
  return entries.map((entry): SnapshotInfo => {
    if (entry && typeof entry === "object") {
      const e = entry as Record<string, unknown>;
      const name = e.name ?? e.Name ?? e.snapshot ?? JSON.stringify(entry);
      const created = e.created ?? e.Created ?? e.created_at;
      return { name: String(name), created: created === undefined ? undefined : String(created) };
    }
    return { name: String(entry) };
  });
}

/**
 * The most recent snapshot by creation time. Throws rather than guess when
 * ddev does not report creation times.
 */
export async function latestSnapshot(target: ProjectTarget): Promise<string | undefined> {
  const snapshots = await listSnapshots(target);
  if (snapshots.length === 0) return undefined;
  const times = snapshots.map((s) => (s.created ? Date.parse(s.created) : NaN));
  if (times.some((t) => Number.isNaN(t))) {
    throw new DdevCommandError("Cannot tell which snapshot is the latest; pass its name (see ddev_snapshot_list)");
  }
  return snapshots[times.indexOf(Math.max(...times))].name;
}

/** Restore a snapshot by name. */
export function restoreSnapshot(target: ProjectTarget, name: string): Promise<string> {
  return runInProject(target, ["snapshot", "restore", assertSnapshotName(name)], { timeoutMs: LONG_TIMEOUT_MS });
}

/**
 * Safety snapshot before a destructive database action. Throws if it fails,
 * so the caller does not go ahead without a way back.
 */
export async function createSafetySnapshot(target: ProjectTarget, action: string): Promise<string> {
  const name = assertSnapshotName(`mcp-before-${action}-${timestamp()}`);
  try {
    await createSnapshot(target, name);
  } catch (error) {
    throw new DdevCommandError(
      `Safety snapshot before ${action} failed, nothing was changed: ${error instanceof Error ? error.message : String(error)}`
    );
  }
  return name;
}
