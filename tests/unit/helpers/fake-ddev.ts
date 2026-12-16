import { chmodSync, copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export interface FakeCall {
  /** Arguments without a leading global `--skip-hooks`. */
  args: string[];
  cwd: string;
  /** True if the call had `--skip-hooks`. */
  skipHooks: boolean;
}

export interface FakeDdev {
  dir: string;
  marker: string;
  calls(): FakeCall[];
  reset(): void;
  cleanup(): void;
}

/** Put a fake `ddev` first on PATH and log every call. */
export function installFakeDdev(): FakeDdev {
  const dir = mkdtempSync(join(tmpdir(), "ddev-mcp-unit-"));
  const bin = join(dir, "ddev");
  copyFileSync(join(__dirname, "fake-ddev.cjs"), bin);
  chmodSync(bin, 0o755);

  const log = join(dir, "calls.log");
  const originalPath = process.env.PATH;
  process.env.PATH = `${dir}:${originalPath}`;
  process.env.FAKE_DDEV_LOG = log;
  process.env.FAKE_DDEV_ROOT = dir;

  return {
    dir,
    marker: join(dir, "PWNED"),
    calls() {
      if (!existsSync(log)) return [];
      return readFileSync(log, "utf8")
        .trim()
        .split("\n")
        .filter(Boolean)
        .map((line) => {
          const { args, cwd } = JSON.parse(line) as { args: string[]; cwd: string };
          const skipHooks = args[0] === "--skip-hooks";
          return { args: skipHooks ? args.slice(1) : args, cwd, skipHooks };
        });
    },
    reset() {
      rmSync(log, { force: true });
      delete process.env.FAKE_DDEV_DBTYPE;
      delete process.env.FAKE_DDEV_NO_SNAPSHOTS;
      delete process.env.FAKE_DDEV_SNAPSHOT_FAIL;
      delete process.env.FAKE_DDEV_SNAPSHOTS_NO_DATES;
      delete process.env.FAKE_DDEV_MAILPIT_EMPTY;
      delete process.env.FAKE_DDEV_DB_DRIVER;
      delete process.env.FAKE_DDEV_NO_ROUTES;
      delete process.env.FAKE_DDEV_PHP_RESULT;
      delete process.env.FAKE_DDEV_PHP_TIMEOUT;
      delete process.env.FAKE_DDEV_DB_HOST;
      delete process.env.FAKE_DDEV_HORIZON_INACTIVE;
      delete process.env.FAKE_DDEV_TESTS_FAIL;
      delete process.env.FAKE_DDEV_DOWN;
      delete process.env.FAKE_DDEV_STATUS;
      delete process.env.FAKE_DDEV_DESCRIBE;
      delete process.env.FAKE_DDEV_EXEC;
    },
    cleanup() {
      process.env.PATH = originalPath;
      delete process.env.FAKE_DDEV_LOG;
      delete process.env.FAKE_DDEV_ROOT;
      delete process.env.FAKE_DDEV_DBTYPE;
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
