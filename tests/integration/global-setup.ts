import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Keep names and STATE_FILE in sync with global-teardown.ts and projects.ts.
const STATE_FILE = join(tmpdir(), "ddev-mcp-integration-state.json");
const HOOK_MARKER = "hook-ran";
const SEED =
  "CREATE TABLE items (id INT PRIMARY KEY, name VARCHAR(50)); INSERT INTO items VALUES (1, 'alpha'), (2, 'beta');";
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
        "CREATE FUNCTION bump() RETURNS INT DETERMINISTIC MODIFIES SQL DATA " +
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
        "CREATE FUNCTION bump() RETURNS int LANGUAGE sql AS $$ UPDATE items SET name = 'bumped' WHERE id = 1; SELECT 1; $$",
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

/**
 * A fresh Laravel app with Telescope, migrated and seeded (one user), with
 * two identical exceptions in its log. Needs network for Composer.
 */
function setupLaravel(path: string): void {
  mkdirSync(path);
  deleteProject(LARAVEL_PROJECT);
  ddev(["config", "--project-type=laravel", "--docroot=public", `--project-name=${LARAVEL_PROJECT}`], path);
  console.log(`\n⏳ starting ${LARAVEL_PROJECT} (composer create-project) …`);
  ddev(["start", "-y"], path);
  ddev(["composer", "create-project", "laravel/laravel", "--no-interaction"], path, 900_000);

  const envFile = join(path, ".env");
  const env = readFileSync(envFile, "utf8")
    .split("\n")
    .filter((line) => !/^#?\s*DB_(CONNECTION|HOST|PORT|DATABASE|USERNAME|PASSWORD)=/.test(line));
  env.push(...Object.entries(LARAVEL_DB).map(([key, value]) => `${key}=${value}`), "");
  writeFileSync(envFile, env.join("\n"));

  const artisan = (...args: string[]) => ddev(["exec", "--raw", "--", "php", "artisan", "--no-interaction", ...args], path, 300_000);
  ddev(["composer", "require", "--dev", "laravel/telescope", "--no-interaction"], path, 900_000);
  artisan("telescope:install");
  artisan("migrate:fresh", "--seed", "--force");
  artisan("tinker", "--execute=report(new RuntimeException('it-boom')); report(new RuntimeException('it-boom'));");
  ddev(["exec", "--raw", "--", "curl", "-fsS", "-o", "/dev/null", "http://127.0.0.1/"], path, 60_000);
}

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

/** Create and start a MySQL, a Postgres and a Laravel project in a temp dir. */
export default async function globalSetup(): Promise<void> {
  ddev(["version"], undefined, 30_000);

  const baseDir = mkdtempSync(join(tmpdir(), "ddev-mcp-it-"));
  const projects: { name: string; database: string; path: string }[] = [];

  try {
    for (const spec of PROJECTS) {
      const path = join(baseDir, spec.database);
      mkdirSync(path);
      deleteProject(spec.name);

      ddev(["config", "--project-type=php", `--project-name=${spec.name}`, `--database=${spec.image}`], path);
      writeFileSync(join(path, "index.php"), "<?php echo 'ok';");

      console.log(`\n⏳ starting ${spec.name} …`);
      ddev(["start", "-y"], path);
      for (const command of spec.seed) ddev(["exec", "--raw", "--", ...command], path, 60_000);
      projects.push({ name: spec.name, database: spec.database, path });
    }

    // A host hook on the MySQL project shows whether a call ran DDEV hooks.
    // Added after seeding, so only the tests' own calls can trigger it.
    const mysqlPath = projects.find((p) => p.database === "mysql")!.path;
    writeFileSync(
      join(mysqlPath, ".ddev", "config.hooks.yaml"),
      `hooks:\n  post-exec:\n    - exec-host: touch ${JSON.stringify(join(baseDir, HOOK_MARKER))}\n`
    );

    setupLaravel(join(baseDir, "laravel"));
  } catch (error) {
    for (const p of PROJECTS) deleteProject(p.name);
    deleteProject(LARAVEL_PROJECT);
    rmSync(baseDir, { recursive: true, force: true });
    throw error;
  }

  writeFileSync(
    STATE_FILE,
    JSON.stringify({
      baseDir,
      projects,
      hookMarker: join(baseDir, HOOK_MARKER),
      laravel: { name: LARAVEL_PROJECT, path: join(baseDir, "laravel") },
    })
  );
}
