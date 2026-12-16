import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Keep names, folders and STATE_FILE in sync with global-teardown.ts and projects.ts.
const STATE_FILE = join(tmpdir(), "ddev-mcp-integration-state.json");
/** The projects stay here between runs (gitignored), because creating them takes minutes. */
const BASE_DIR = join(__dirname, "../../.integration-projects");
/** In CI, or with DDEV_MCP_IT_FRESH=1, projects are created anew and deleted afterwards. */
const FRESH = Boolean(process.env.CI) || process.env.DDEV_MCP_IT_FRESH === "1";
/** Written once a project is completely set up; without it, it is created again. */
const READY_FILE = ".ddev-mcp-it-ready";
const HOOK_MARKER = "hook-ran";

const SEED =
  "DROP TABLE IF EXISTS items; CREATE TABLE items (id INT PRIMARY KEY, name VARCHAR(50)); INSERT INTO items VALUES (1, 'alpha'), (2, 'beta');";
// bump() writes although it is called from a plain SELECT, which the
// read-only regex lets through. Only the read-only session can stop it.
const PROJECTS = [
  {
    name: "ddev-mcp-it-mysql",
    database: "mysql",
    image: "mysql:8.0",
    seed: [
      ["mysql", "-e", SEED],
      [
        "mysql",
        "-uroot",
        "-proot",
        // The function body contains ';', so use another statement delimiter.
        "--delimiter=//",
        "db",
        "-e",
        "DROP FUNCTION IF EXISTS bump// CREATE FUNCTION bump() RETURNS INT DETERMINISTIC MODIFIES SQL DATA " +
          "BEGIN UPDATE items SET name = 'bumped' WHERE id = 1; RETURN 1; END",
      ],
    ],
  },
  {
    name: "ddev-mcp-it-pg",
    database: "postgres",
    image: "postgres:17",
    seed: [
      ["psql", "-v", "ON_ERROR_STOP=1", "-c", SEED],
      [
        "psql",
        "-v",
        "ON_ERROR_STOP=1",
        "-c",
        "CREATE OR REPLACE FUNCTION bump() RETURNS int LANGUAGE sql AS $$ UPDATE items SET name = 'bumped' WHERE id = 1; SELECT 1; $$",
      ],
    ],
  },
];

const LARAVEL_PROJECT = "ddev-mcp-it-laravel";

/** DDEV's database for the Laravel app (create-project leaves it on SQLite). */
const LARAVEL_DB = {
  DB_CONNECTION: "mariadb",
  DB_HOST: "db",
  DB_PORT: "3306",
  DB_DATABASE: "db",
  DB_USERNAME: "db",
  DB_PASSWORD: "db",
};

/** Files come from fixtures/<folder>; both run without a database. */
const NODE_PROJECTS = [
  // nginx runs in the container and there is no daemon: the tests add one with `configure`.
  { name: "ddev-mcp-it-next", folder: "next", config: ["--nodejs-version=24"], extras: "", install: ["npm", "install", "--no-audit", "--no-fund"] },
  // Set up like a typical DDEV project for Nuxt: no nginx, dev server as a daemon at the main URL.
  {
    name: "ddev-mcp-it-nuxt",
    folder: "nuxt",
    config: ["--nodejs-version=24", "--corepack-enable", "--webserver-type=generic"],
    extras: `web_extra_daemons:
  - name: nuxt-dev
    command: "test -d node_modules && pnpm dev --host 0.0.0.0 --port 3000 || sleep infinity"
    directory: /var/www/html
web_extra_exposed_ports:
  - name: nuxt
    container_port: 3000
    http_port: 80
    https_port: 443
`,
    install: ["pnpm", "install"],
  },
];

const ALL_NAMES = [...PROJECTS.map((p) => p.name), LARAVEL_PROJECT, ...NODE_PROJECTS.map((p) => p.name)];

function ddev(args: string[], cwd?: string, timeout = 300_000): string {
  return execFileSync("ddev", args, { cwd, encoding: "utf8", stdio: "pipe", timeout });
}

function deleteProject(name: string): void {
  try {
    ddev(["delete", "-Oy", name], undefined, 120_000);
  } catch {
    // Project did not exist.
  }
}

/**
 * Folder of a project, created with `create` unless an earlier run left it
 * complete. `reset` then brings the started project into the state the tests
 * expect, in both cases.
 */
function prepare(name: string, folder: string, create: (path: string) => void, reset: (path: string) => void): string {
  const path = join(BASE_DIR, folder);
  if (existsSync(join(path, READY_FILE))) {
    console.log(`\n⏳ reusing ${name} …`);
    // What an earlier run may have left behind.
    rmSync(join(path, ".ddev", "config.hooks.yaml"), { force: true });
    rmSync(join(path, ".ddev", "config.node-dev.yaml"), { force: true });
    ddev(["start", "-y"], path);
  } else {
    console.log(`\n⏳ creating ${name} …`);
    deleteProject(name);
    rmSync(path, { recursive: true, force: true });
    mkdirSync(path, { recursive: true });
    create(path);
    writeFileSync(join(path, READY_FILE), "");
  }
  reset(path);
  return path;
}

/** Snapshots of earlier runs would collide with the names the tests use. */
function removeSnapshots(path: string): void {
  try {
    ddev(["snapshot", "--cleanup", "-y"], path);
  } catch {
    // There were none.
  }
}

/** A fresh Laravel app with Telescope. Needs network for Composer. */
function createLaravel(path: string): void {
  ddev(["config", "--project-type=laravel", "--docroot=public", `--project-name=${LARAVEL_PROJECT}`], path);
  ddev(["start", "-y"], path);
  ddev(["composer", "create-project", "laravel/laravel", "--no-interaction"], path, 900_000);

  const envFile = join(path, ".env");
  const env = readFileSync(envFile, "utf8")
    .split("\n")
    .filter((line) => !/^#?\s*DB_(CONNECTION|HOST|PORT|DATABASE|USERNAME|PASSWORD)=/.test(line));
  env.push(...Object.entries(LARAVEL_DB).map(([key, value]) => `${key}=${value}`), "");
  writeFileSync(envFile, env.join("\n"));

  ddev(["composer", "require", "--dev", "laravel/telescope", "--no-interaction"], path, 900_000);
  ddev(["exec", "--raw", "--", "php", "artisan", "telescope:install", "--no-interaction"], path);
}

/** Migrated and seeded (one user), two identical exceptions in the log, one request in Telescope. */
function resetLaravel(path: string): void {
  const artisan = (...args: string[]) => ddev(["exec", "--raw", "--", "php", "artisan", "--no-interaction", ...args], path);
  removeSnapshots(path);
  rmSync(join(path, "storage", "logs", "laravel.log"), { force: true });
  artisan("migrate:fresh", "--seed", "--force");
  artisan("tinker", "--execute=report(new RuntimeException('it-boom')); report(new RuntimeException('it-boom'));");
  ddev(["exec", "--raw", "--", "curl", "-fsS", "-o", "/dev/null", "http://127.0.0.1/"], path, 60_000);
}

/** Create (first run) or reuse the MySQL, Postgres, Laravel, Next and Nuxt projects and start them. */
export default async function globalSetup(): Promise<void> {
  ddev(["version"], undefined, 30_000);
  if (FRESH) {
    for (const name of ALL_NAMES) deleteProject(name);
    rmSync(BASE_DIR, { recursive: true, force: true });
  }
  mkdirSync(BASE_DIR, { recursive: true });

  const projects = PROJECTS.map((spec) => ({
    name: spec.name,
    database: spec.database,
    path: prepare(
      spec.name,
      spec.database,
      (path) => {
        ddev(["config", "--project-type=php", `--project-name=${spec.name}`, `--database=${spec.image}`], path);
        writeFileSync(join(path, "index.php"), "<?php echo 'ok';");
        ddev(["start", "-y"], path);
      },
      (path) => {
        removeSnapshots(path);
        // Exports of earlier runs: ddev_export_db never overwrites a file.
        rmSync(join(path, ".tarballs"), { recursive: true, force: true });
        for (const command of spec.seed) ddev(["exec", "--raw", "--", ...command], path, 60_000);
      }
    ),
  }));

  // A host hook on the MySQL project shows whether a call ran DDEV hooks.
  // Added after seeding, so only the tests' own calls can trigger it.
  const mysqlPath = projects.find((p) => p.database === "mysql")!.path;
  writeFileSync(
    join(mysqlPath, ".ddev", "config.hooks.yaml"),
    `hooks:\n  post-exec:\n    - exec-host: touch ${JSON.stringify(join(BASE_DIR, HOOK_MARKER))}\n`
  );

  const laravel = prepare(LARAVEL_PROJECT, "laravel", createLaravel, resetLaravel);

  const copyFixtures = (folder: string, path: string) => cpSync(join(__dirname, "fixtures", folder), path, { recursive: true });
  const node = Object.fromEntries(
    NODE_PROJECTS.map(({ name, folder, config, extras, install }) => [
      folder,
      {
        name,
        path: prepare(
          name,
          folder,
          (path) => {
            copyFixtures(folder, path);
            ddev(["config", "--project-type=generic", "--docroot=", `--project-name=${name}`, "--omit-containers=db", ...config], path);
            if (extras) writeFileSync(join(path, ".ddev", "config.dev.yaml"), extras);
            ddev(["start", "-y"], path);
            ddev(["exec", "--raw", "--", ...install], path, 900_000);
          },
          (path) => copyFixtures(folder, path)
        ),
      },
    ])
  );

  writeFileSync(
    STATE_FILE,
    JSON.stringify({ projects, hookMarker: join(BASE_DIR, HOOK_MARKER), laravel: { name: LARAVEL_PROJECT, path: laravel }, node })
  );
}
