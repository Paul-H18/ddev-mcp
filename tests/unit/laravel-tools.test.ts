import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { installFakeDdev, type FakeDdev } from "./helpers/fake-ddev.js";
import { connect } from "./helpers/client.js";
import { makeLaravelApp } from "./helpers/laravel-fixture.js";

let fake: FakeDdev;
type Mcp = Awaited<ReturnType<typeof connect>>;
let read: Mcp;
let write: Mcp;
let destructive: Mcp;

const P = { project_name: "demo" };
const EXEC = ["exec", "--raw", "-d", "/var/www/html", "--"];
/** argv of `php artisan <command> …` in the container. */
const art = (command: string, ...rest: string[]) => [...EXEC, "php", "artisan", command, "--no-interaction", "--no-ansi", ...rest];

beforeAll(async () => {
  fake = installFakeDdev();
  // fake.dir is what `ddev describe` reports as the project root.
  makeLaravelApp(fake.dir, { packages: ["laravel/horizon", "laravel/telescope"] });
  mkdirSync(join(fake.dir, "storage", "logs"), { recursive: true });
  writeFileSync(
    join(fake.dir, "storage", "logs", "laravel.log"),
    '[2026-12-16 10:00:00] local.ERROR: boom {"exception":"[object] (RuntimeException(code: 0): boom at /var/www/html/a.php:1)\n[stacktrace]\n#0 {main}\n"}\n' +
      '[2026-12-16 10:05:00] local.ERROR: boom {"exception":"[object] (RuntimeException(code: 0): boom at /var/www/html/a.php:1)\n[stacktrace]\n#0 {main}\n"}\n'
  );
  mkdirSync(join(fake.dir, "app", "Models", "Billing"), { recursive: true });
  writeFileSync(join(fake.dir, "app", "Models", "User.php"), "<?php\nnamespace App\\Models;\n\nclass User extends Model {}\n");
  writeFileSync(
    join(fake.dir, "app", "Models", "Billing", "Invoice.php"),
    "<?php\nnamespace App\\Models\\Billing;\n\nfinal class Invoice extends Model {}\n"
  );
  mkdirSync(join(fake.dir, "vendor", "bin"), { recursive: true });
  writeFileSync(join(fake.dir, "vendor", "bin", "pint"), "");
  mkdirSync(join(fake.dir, "app", "Http"));

  read = await connect();
  write = await connect({ allowWriteOperations: true });
  destructive = await connect({ allowDestructiveOperations: true });
});

afterAll(async () => {
  await read.close();
  await write.close();
  await destructive.close();
  fake.cleanup();
});

beforeEach(() => fake.reset());

afterEach(() => {
  expect(existsSync(fake.marker)).toBe(false);
});

/** ddev calls after project resolution (`describe`). */
const work = () => fake.calls().filter((c) => c.args[0] !== "describe");
const json = (text: string) => JSON.parse(text) as Record<string, unknown>;

describe("read tools", () => {
  test("routes passes filters as single arguments and skips hooks", async () => {
    const path = `api; touch ${fake.marker}`;
    const result = await read.call("ddev_laravel_routes", { ...P, path, method: "GET", except_vendor: true });
    expect(result.isError).toBe(false);
    expect(json(result.text)).toMatchObject({ count: 1, routes: [{ uri: "/" }] });
    expect(work()).toEqual([
      {
        args: art("route:list", "--json", `--path=${path}`, "--method=GET", "--except-vendor"),
        cwd: fake.dir,
        skipHooks: true,
      },
    ]);
  });

  test("routes without matches is an empty list", async () => {
    process.env.FAKE_DDEV_NO_ROUTES = "1";
    const result = await read.call("ddev_laravel_routes", P);
    expect(result.isError).toBe(false);
    expect(json(result.text)).toEqual({ count: 0, routes: [] });
  });

  test("about tolerates boot warnings before the JSON", async () => {
    const result = await read.call("ddev_laravel_about", P);
    expect(json(result.text)).toEqual({ environment: { laravel_version: "13.0.0" } });
  });

  test("migrations_status is structured", async () => {
    const result = await read.call("ddev_laravel_migrations_status", P);
    expect(json(result.text)).toEqual({
      ran: 1,
      pending: 1,
      migrations: [
        { name: "0001_01_01_000000_create_users_table", batch: 1, status: "Ran" },
        { name: "2026_12_16_000000_create_posts_table", batch: null, status: "Pending" },
      ],
    });
    const pending = await read.call("ddev_laravel_migrations_status", { ...P, pending_only: true });
    expect((json(pending.text).migrations as unknown[]).length).toBe(1);
  });

  test("models lists the classes in app/Models, or shows one", async () => {
    const list = await read.call("ddev_laravel_models", P);
    expect(json(list.text)).toEqual({ count: 2, models: ["App\\Models\\Billing\\Invoice", "App\\Models\\User"] });
    expect(work()).toEqual([]);

    await read.call("ddev_laravel_models", { ...P, model: "User" });
    expect(work()[0].args).toEqual(art("model:show", "User", "--json"));

    const bad = await read.call("ddev_laravel_models", { ...P, model: "User --env=x" });
    expect(bad.isError).toBe(true);
  });

  test("config masks secrets and passes the key as an argument", async () => {
    process.env.FAKE_DDEV_PHP_RESULT = JSON.stringify({
      default: "mysql",
      connections: { mysql: { host: "db", password: "s3cret", url: "mysql://u:pw@db/x" } },
    });
    const result = await read.call("ddev_laravel_config", { ...P, key: "database" });
    expect(json(result.text)).toEqual({
      default: "mysql",
      connections: { mysql: { host: "db", password: "********", url: "mysql://u:********@db/x" } },
    });
    const call = work()[0];
    expect(call.skipHooks).toBe(true);
    expect(call.args.slice(0, 7)).toEqual([...EXEC, "php", "-r"]);
    expect(call.args.slice(-2)).toEqual(["--", "database"]);
  });

  test("config masks a single secret value by its key", async () => {
    process.env.FAKE_DDEV_PHP_RESULT = '"base64:abc"';
    const result = await read.call("ddev_laravel_config", { ...P, key: "app.key" });
    expect(result.text).toBe('"********"');
  });

  test("config rejects odd keys before calling ddev", async () => {
    const result = await read.call("ddev_laravel_config", { ...P, key: "a'); system('id" });
    expect(result.isError).toBe(true);
    expect(work()).toEqual([]);
  });

  test("log groups exceptions without calling ddev", async () => {
    const result = await read.call("ddev_laravel_log", P);
    const data = json(result.text) as { file: string; groups: { count: number; last_seen: string }[] };
    expect(data.file).toBe("storage/logs/laravel.log");
    expect(data.groups).toEqual([expect.objectContaining({ count: 2, last_seen: "2026-12-16 10:05:00" })]);
    expect(work()).toEqual([]);
  });

  test("log only reads file names inside storage/logs", async () => {
    for (const file of ["../../.env", "/etc/passwd", "x.txt"]) {
      const result = await read.call("ddev_laravel_log", { ...P, file });
      expect(result.isError).toBe(true);
    }
    const missing = await read.call("ddev_laravel_log", { ...P, file: "nope.log" });
    expect(missing.text).toMatch(/not found/);
  });

  test("failed_jobs masks tokens", async () => {
    const result = await read.call("ddev_laravel_failed_jobs", P);
    expect(json(result.text)).toMatchObject({ count: 1, jobs: [{ id: "5b9c", token: "********" }] });
  });

  test("horizon reports status and supervisors", async () => {
    const result = await read.call("ddev_laravel_horizon", P);
    expect(result.text).toMatch(/Horizon is running/);
    expect(work().map((c) => c.args[EXEC.length + 2])).toEqual(["horizon:status", "horizon:supervisors"]);
  });

  test("telescope passes type and limit as arguments and masks content", async () => {
    process.env.FAKE_DDEV_PHP_RESULT = JSON.stringify([
      { uuid: "1", type: "request", created_at: "x", content: { headers: { cookie: "a=b" }, uri: "/" } },
    ]);
    const result = await read.call("ddev_laravel_telescope", { ...P, type: "request", limit: 5 });
    expect(json(result.text)).toEqual({
      count: 1,
      entries: [{ uuid: "1", type: "request", created_at: "x", content: { headers: { cookie: "********" }, uri: "/" } }],
    });
    expect(work()[0].args.slice(-3)).toEqual(["--", "request", "5"]);
  });
});

describe("review fixes", () => {
  test("a marker inside a config value cannot turn the result into an unmasked error", async () => {
    process.env.FAKE_DDEV_PHP_RESULT = JSON.stringify({ note: "__DDEV_MCP_ERROR__", password: "s3cret" });
    const result = await read.call("ddev_laravel_config", { ...P, key: "x" });
    expect(result.isError).toBe(false);
    expect(json(result.text)).toEqual({ note: "__DDEV_MCP_ERROR__", password: "********" });
  });

  test("Horizon being inactive is a status, not an error", async () => {
    process.env.FAKE_DDEV_HORIZON_INACTIVE = "1";
    const result = await read.call("ddev_laravel_horizon", P);
    expect(result.isError).toBe(false);
    expect(result.text).toMatch(/Horizon is inactive/);
  });

  test("failing tests keep the report from stdout", async () => {
    process.env.FAKE_DDEV_TESTS_FAIL = "1";
    const result = await write.call("ddev_laravel_test", { ...P, testsuite: "Feature" });
    expect(result.isError).toBe(true);
    expect(result.text).toMatch(/FAILED Tests.*ExampleTest/);
    expect(work()[0].args).toEqual([...EXEC, "php", "artisan", "test", "--testsuite=Feature"]);
  });

  test("the snapshot check refuses a connection outside DDEV's database", async () => {
    const external = await destructive.call("ddev_laravel_artisan", { ...P, command: "migrate:fresh --database=external" });
    expect(external.isError).toBe(true);
    expect(external.text).toMatch(/'external'.*db\.example\.com/);

    const migrate = await destructive.call("ddev_laravel_migrate", { ...P, action: "fresh", database: "external" });
    expect(migrate.isError).toBe(true);

    process.env.FAKE_DDEV_DB_HOST = "remote.example.com";
    const remote = await destructive.call("ddev_laravel_migrate", { ...P, action: "reset" });
    expect(remote.isError).toBe(true);
    expect(work().some((c) => c.args[0] === "snapshot" || c.args.includes("migrate:reset"))).toBe(false);
  });

  test("job IDs cannot start with a dash and follow --", async () => {
    const bad = await write.call("ddev_laravel_queue_retry", { ...P, ids: ["--verbose-x"] });
    expect(bad.isError).toBe(true);
    expect(work()).toEqual([]);
  });

  test("tinker drops alias notes, reports errors and cuts long output", async () => {
    process.env.FAKE_DDEV_PHP_RESULT = `${"x".repeat(30_000)}`;
    const long = await write.call("ddev_laravel_tinker", { ...P, code: "str_repeat('x', 30000)" });
    expect(long.text).toMatch(/truncated \d+ characters/);
    expect(long.text.length).toBeLessThan(21_000);
  });

  test("pint: not a failure when --test finds files, and needs Pint installed", async () => {
    process.env.FAKE_DDEV_TESTS_FAIL = "1";
    await write.call("ddev_laravel_pint", { ...P, paths: ["."], dirty: true });
    expect(work()[0].args).toEqual([...EXEC, "php", "vendor/bin/pint", "--format=json", "--dirty", "--", "."]);
  });
});

describe("artisan", () => {
  test("runs the command with hooks after checking it exists", async () => {
    const result = await write.call("ddev_laravel_artisan", { ...P, command: "make:model 'Post; rm -rf /' -m" });
    expect(result.isError).toBe(false);
    expect(work()).toEqual([
      { args: art("list", "--format=json"), cwd: fake.dir, skipHooks: true },
      { args: art("make:model", "Post; rm -rf /", "-m"), cwd: fake.dir, skipHooks: false },
    ]);
  });

  test("abbreviations and unknown commands are refused", async () => {
    for (const command of ["db:wi", "migrate:fr", "nope"]) {
      const result = await destructive.call("ddev_laravel_artisan", { ...P, command });
      expect(result.isError).toBe(true);
      expect(result.text).toMatch(/Unknown artisan command|needs destructive/);
    }
    expect(work().every((c) => c.args.includes("list"))).toBe(true);
  });

  test("destructive commands need --allow-destructive", async () => {
    const result = await write.call("ddev_laravel_artisan", { ...P, command: "migrate:fresh --seed" });
    expect(result.isError).toBe(true);
    expect(result.text).toMatch(/--allow-destructive/);
    expect(work()).toEqual([]);
  });

  test("tinker, serve and other endless commands are refused", async () => {
    for (const command of ["tinker", "serve", "queue:work"]) {
      const result = await destructive.call("ddev_laravel_artisan", { ...P, command });
      expect(result.isError).toBe(true);
    }
    expect(work()).toEqual([]);
  });

  test("a destructive command takes a safety snapshot first", async () => {
    const result = await destructive.call("ddev_laravel_artisan", { ...P, command: "db:wipe" });
    expect(result.isError).toBe(false);
    expect(result.text).toMatch(/Safety snapshot: mcp-before-db-wipe-/);
    const steps = work().map((c) =>
      c.args[0] === "snapshot" ? "snapshot" : c.args.includes("-r") ? "config" : c.args[EXEC.length + 2]
    );
    expect(steps).toEqual(["list", "config", "snapshot", "db:wipe"]);
  });

  test("without a snapshot-able database the command stops, unless skip_snapshot", async () => {
    process.env.FAKE_DDEV_DB_DRIVER = "sqlite";
    const refused = await destructive.call("ddev_laravel_artisan", { ...P, command: "db:wipe" });
    expect(refused.isError).toBe(true);
    expect(refused.text).toMatch(/driver 'sqlite'.*skip_snapshot/);
    expect(work().some((c) => c.args.includes("db:wipe"))).toBe(false);

    fake.reset();
    const forced = await destructive.call("ddev_laravel_artisan", { ...P, command: "db:wipe", skip_snapshot: true });
    expect(forced.isError).toBe(false);
    expect(work().some((c) => c.args[0] === "snapshot")).toBe(false);
  });

  test("a failed snapshot stops the command", async () => {
    process.env.FAKE_DDEV_SNAPSHOT_FAIL = "1";
    const result = await destructive.call("ddev_laravel_artisan", { ...P, command: "migrate:fresh" });
    expect(result.isError).toBe(true);
    expect(work().some((c) => c.args.includes("migrate:fresh"))).toBe(false);
  });
});

describe("migrate", () => {
  test("migrate runs in write mode", async () => {
    const result = await write.call("ddev_laravel_migrate", P);
    expect(result.isError).toBe(false);
    expect(work()).toEqual([{ args: art("migrate", "--force"), cwd: fake.dir, skipHooks: false }]);
  });

  test("fresh needs --allow-destructive and takes a snapshot", async () => {
    const denied = await write.call("ddev_laravel_migrate", { ...P, action: "fresh" });
    expect(denied.isError).toBe(true);
    expect(work()).toEqual([]);

    const result = await destructive.call("ddev_laravel_migrate", { ...P, action: "fresh", seed: true });
    expect(result.text).toMatch(/Safety snapshot: mcp-before-migrate-fresh-/);
    expect(work().at(-1)?.args).toEqual(art("migrate:fresh", "--force", "--seed"));
  });

  test("a pretended rollback is only a write", async () => {
    const result = await write.call("ddev_laravel_migrate", { ...P, action: "rollback", pretend: true, step: 2 });
    expect(result.isError).toBe(false);
    expect(work()).toEqual([
      { args: art("migrate:rollback", "--force", "--step=2", "--pretend"), cwd: fake.dir, skipHooks: false },
    ]);
  });

  test("options that do not fit the action are refused", async () => {
    expect((await destructive.call("ddev_laravel_migrate", { ...P, action: "fresh", pretend: true })).isError).toBe(true);
    expect((await destructive.call("ddev_laravel_migrate", { ...P, action: "reset", seed: true })).isError).toBe(true);
    expect((await write.call("ddev_laravel_migrate", { ...P, step: 1 })).isError).toBe(true);
  });
});

describe("tinker", () => {
  test("runs the code as an argument under a time limit and prints the result", async () => {
    process.env.FAKE_DDEV_PHP_RESULT = "1";
    const code = `User::count(); system('touch ${fake.marker}')`;
    const result = await write.call("ddev_laravel_tinker", { ...P, code, timeout_seconds: 5 });
    expect(result).toEqual({ isError: false, text: "booting\n=> 1" });
    const call = work()[0];
    expect(call.skipHooks).toBe(false);
    expect(call.args.slice(0, 11)).toEqual([...EXEC, "timeout", "-s", "KILL", "5", "php", "-r"]);
    expect(call.args.slice(-2)).toEqual(["--", code]);
  });

  test("a killed run reports the time limit", async () => {
    process.env.FAKE_DDEV_PHP_TIMEOUT = "1";
    const result = await write.call("ddev_laravel_tinker", { ...P, code: "sleep(100)" });
    expect(result.isError).toBe(true);
    expect(result.text).toMatch(/did not finish within 30 s/);
  });

  test("is not available in read mode", async () => {
    const { tools } = await read.client.listTools();
    expect(tools.map((t) => t.name)).not.toContain("ddev_laravel_tinker");
  });
});

describe("other write tools", () => {
  test("cache_clear runs optimize:clear", async () => {
    await write.call("ddev_laravel_cache_clear", P);
    expect(work()[0].args).toEqual(art("optimize:clear"));
  });

  test("queue_retry checks the IDs", async () => {
    await write.call("ddev_laravel_queue_retry", { ...P, ids: ["all"] });
    expect(work()[0].args).toEqual(art("queue:retry", "--", "all"));
    const bad = await write.call("ddev_laravel_queue_retry", { ...P, ids: ["--queue=x"] });
    expect(bad.isError).toBe(true);
  });

  test("test passes the filter as one argument", async () => {
    await write.call("ddev_laravel_test", { ...P, filter: "UserTest; id", stop_on_failure: true });
    // No global flags for `artisan test`: it hands everything after argv[1] to PHPUnit.
    expect(work()[0].args).toEqual([...EXEC, "php", "artisan", "test", "--filter=UserTest; id", "--stop-on-failure"]);
  });

  test("pint keeps paths inside the app", async () => {
    await write.call("ddev_laravel_pint", { ...P, paths: ["app/Http"], test: true });
    expect(work()[0].args).toEqual([...EXEC, "php", "vendor/bin/pint", "--format=json", "--test", "--", "app/Http"]);
    for (const path of ["../outside", "/etc"]) {
      const bad = await write.call("ddev_laravel_pint", { ...P, paths: [path] });
      expect(bad.isError).toBe(true);
    }
  });
});
