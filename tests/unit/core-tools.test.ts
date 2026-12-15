import { existsSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { installFakeDdev, type FakeDdev } from "./helpers/fake-ddev.js";
import { connect } from "./helpers/client.js";
import { mergeLogStreams } from "../../src/tools/ddev_logs.js";
import { extractLinks } from "../../src/mailpit-service.js";

let fake: FakeDdev;
type Mcp = Awaited<ReturnType<typeof connect>>;
let read: Mcp;
let write: Mcp;
let destructive: Mcp;

beforeAll(async () => {
  fake = installFakeDdev();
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
const P = { project_name: "demo" };

describe("project lifecycle", () => {
  test.each([
    ["ddev_start_project", ["start", "--skip-confirmation"]],
    ["ddev_stop_project", ["stop"]],
    ["ddev_restart_project", ["restart", "--skip-confirmation"]],
  ])("%s runs in the project with hooks", async (tool, args) => {
    const result = await write.call(tool, P);
    expect(result.isError).toBe(false);
    expect(work()).toEqual([{ args, cwd: fake.dir, skipHooks: false }]);
  });
});

describe("logs and services", () => {
  test("logs merges both streams in time order without hooks", async () => {
    const result = await read.call("ddev_logs", { ...P, service: "db", tail: 20 });
    expect(work()).toEqual([{ args: ["logs", "-s", "db", "--tail", "20", "-t"], cwd: fake.dir, skipHooks: true }]);
    expect(result.text.indexOf("PHP Warning")).toBeLessThan(result.text.indexOf("GET /index.php"));
    expect(result.text).not.toMatch(/2026-12-15T/);
  });

  test("logs keeps timestamps on request", async () => {
    const result = await read.call("ddev_logs", { ...P, timestamps: true });
    expect(result.text).toMatch(/2026-12-15T10:00:01/);
  });

  test("mergeLogStreams keeps lines without timestamps", () => {
    expect(mergeLogStreams("b\n", "a\n", false)).toBe("b\na");
  });

  test("describe_services lists services and the Mailpit URL", async () => {
    const result = await read.call("ddev_describe_services", P);
    const data = JSON.parse(result.text) as { services: { name: string }[]; mailpit_url: string };
    expect(data.services.map((s) => s.name)).toEqual(["web", "db"]);
    expect(data.mailpit_url).toBe("https://demo.ddev.site:8026");
  });

  test("exec_service runs sh -c in the chosen container", async () => {
    const command = `echo $(touch ${fake.marker})`;
    await write.call("ddev_exec_service", { ...P, service: "redis", command, user: "root" });
    expect(work()[0].args).toEqual(["exec", "-s", "redis", "-u", "root", "--raw", "--", "sh", "-c", command]);
  });

  test.each([
    ["ddev_exec_service", { service: "db; touch x", command: "ls" }, /Invalid service name/],
    ["ddev_exec_service", { service: "db", command: "ls", user: "root -s web" }, /Invalid user name/],
    ["ddev_logs", { service: "$(touch x)" }, /Invalid service name/],
  ])("%s rejects %j before calling ddev", async (tool, args, message) => {
    const result = await write.call(tool, { ...P, ...args });
    expect(result.isError).toBe(true);
    expect(result.text).toMatch(message);
    expect(work()).toEqual([]);
  });
});

describe("database introspection", () => {
  test("mysql uses fixed statements in a read-only session without hooks", async () => {
    await write.call("ddev_db_list_tables", P);
    await write.call("ddev_db_describe_table", { ...P, table: "users" });
    await write.call("ddev_db_list_databases", P);
    const execs = work();
    expect(execs.map((c) => c.args.at(-1))).toEqual(["SHOW TABLES", "DESCRIBE `users`", "SHOW DATABASES"]);
    for (const call of execs) {
      expect(call.skipHooks).toBe(true);
      expect(call.args).toContain("--init-command=SET SESSION TRANSACTION READ ONLY");
    }
  });

  test("postgres uses meta commands and quotes schema.table", async () => {
    process.env.FAKE_DDEV_DBTYPE = "postgres";
    await read.call("ddev_db_describe_table", { ...P, table: "public.users" });
    await read.call("ddev_db_list_databases", P);
    expect(work().map((c) => c.args.at(-1))).toEqual(['\\d "public"."users"', "\\l"]);
  });

  test.each(["users; DROP TABLE x", "users`", 'a"b', "a.b.c", "$(touch x)"])("rejects table name %s", async (table) => {
    const result = await read.call("ddev_db_describe_table", { ...P, table });
    expect(result.isError).toBe(true);
    expect(result.text).toMatch(/Invalid table name/);
    expect(work()).toEqual([]);
  });
});

describe("snapshots", () => {
  test("create passes the name and runs hooks", async () => {
    await write.call("ddev_snapshot_create", { ...P, name: "before-test" });
    expect(work()).toEqual([{ args: ["snapshot", "--name", "before-test"], cwd: fake.dir, skipHooks: false }]);
  });

  test("list shows names and dates without hooks", async () => {
    const result = await read.call("ddev_snapshot_list", P);
    expect(result.text).toMatch(/older/);
    expect(result.text).toMatch(/newer \(2026-02-01/);
    expect(work()[0].skipHooks).toBe(true);
  });

  test("restore creates a safety snapshot first", async () => {
    const result = await destructive.call("ddev_snapshot_restore", { ...P, name: "older" });
    expect(result.isError).toBe(false);
    const calls = work().map((c) => c.args);
    expect(calls[0][0]).toBe("snapshot");
    expect(calls[0][1]).toBe("--name");
    expect(calls[0][2]).toMatch(/^mcp-before-restore-\d{8}-\d{6}$/);
    expect(calls[1]).toEqual(["snapshot", "restore", "older"]);
    expect(result.text).toMatch(/Safety snapshot: mcp-before-restore-/);
  });

  test("latest is resolved before the safety snapshot", async () => {
    await destructive.call("ddev_snapshot_restore", { ...P, latest: true });
    const calls = work().map((c) => c.args);
    expect(calls[0]).toEqual(["snapshot", "--list", "-j"]);
    expect(calls.at(-1)).toEqual(["snapshot", "restore", "newer"]);
  });

  test("latest is not guessed when ddev reports no creation times", async () => {
    process.env.FAKE_DDEV_SNAPSHOTS_NO_DATES = "1";
    const result = await destructive.call("ddev_snapshot_restore", { ...P, latest: true });
    expect(result.isError).toBe(true);
    expect(result.text).toMatch(/Cannot tell which snapshot is the latest/);
    expect(work().some((c) => c.args[1] === "restore" || c.args[1] === "--name")).toBe(false);
  });

  test("skip_snapshot skips the safety snapshot", async () => {
    await destructive.call("ddev_snapshot_restore", { ...P, name: "older", skip_snapshot: true });
    expect(work().map((c) => c.args)).toEqual([["snapshot", "restore", "older"]]);
  });

  test("a failed safety snapshot aborts the restore", async () => {
    process.env.FAKE_DDEV_SNAPSHOT_FAIL = "1";
    const result = await destructive.call("ddev_snapshot_restore", { ...P, name: "older" });
    expect(result.isError).toBe(true);
    expect(result.text).toMatch(/Safety snapshot before restore failed, nothing was changed/);
    expect(work().some((c) => c.args[1] === "restore")).toBe(false);
  });

  test("restore without snapshots or arguments is rejected", async () => {
    process.env.FAKE_DDEV_NO_SNAPSHOTS = "1";
    expect((await destructive.call("ddev_snapshot_restore", { ...P, latest: true })).text).toMatch(/no snapshots/);
    expect((await destructive.call("ddev_snapshot_restore", P)).text).toMatch(/snapshot name or set latest/);
    expect(work().some((c) => c.args[1] === "restore")).toBe(false);
  });

  test.each(["../x", "a b", "-n", "$(touch x)"])("rejects snapshot name %s", async (name) => {
    const result = await destructive.call("ddev_snapshot_restore", { ...P, name, skip_snapshot: true });
    expect(result.isError).toBe(true);
    expect(result.text).toMatch(/Invalid snapshot name/);
    expect(work().some((c) => c.args[1] === "restore")).toBe(false);
  });
});

describe("export and import", () => {
  const tarballs = () => join(fake.dir, ".tarballs");
  afterEach(() => rmSync(tarballs(), { recursive: true, force: true }));

  test("export writes into .tarballs without hooks", async () => {
    const result = await read.call("ddev_export_db", { ...P, file: "backup.sql.gz" });
    expect(result.isError).toBe(false);
    expect(work()).toEqual([
      { args: ["export-db", "--file", join(tarballs(), "backup.sql.gz")], cwd: fake.dir, skipHooks: true },
    ]);
  });

  test("export picks a default name and passes the database", async () => {
    await read.call("ddev_export_db", { ...P, database: "other" });
    const args = work()[0].args;
    expect(args[2]).toMatch(/\/\.tarballs\/other-\d{8}-\d{6}\.sql\.gz$/);
    expect(args.slice(3)).toEqual(["--database", "other"]);
  });

  test("export never overwrites a file", async () => {
    mkdirSync(tarballs());
    writeFileSync(join(tarballs(), "taken.sql"), "x");
    const result = await read.call("ddev_export_db", { ...P, file: "taken.sql" });
    expect(result.isError).toBe(true);
    expect(result.text).toMatch(/already exists/);
    expect(work()).toEqual([]);
  });

  test.each(["../escape.sql", "/tmp/x.sql", "dir/x.sql", "dump.txt", "-f.sql"])(
    "export rejects file name %s",
    async (file) => {
      const result = await read.call("ddev_export_db", { ...P, file });
      expect(result.isError).toBe(true);
      expect(work()).toEqual([]);
    }
  );

  test("export refuses a .tarballs symlink that leaves the project", async () => {
    const outside = join(tmpdir(), `ddev-mcp-outside-${process.pid}`);
    mkdirSync(outside, { recursive: true });
    symlinkSync(outside, tarballs());
    try {
      const result = await read.call("ddev_export_db", { ...P, file: "x.sql" });
      expect(result.isError).toBe(true);
      expect(result.text).toMatch(/outside the project/);
    } finally {
      rmSync(tarballs(), { force: true });
      rmSync(outside, { recursive: true, force: true });
    }
  });

  test("import takes a file inside the project, snapshots first and runs hooks", async () => {
    mkdirSync(tarballs());
    writeFileSync(join(tarballs(), "dump.sql"), "SELECT 1;");
    const result = await destructive.call("ddev_import_db", { ...P, file: ".tarballs/dump.sql", database: "db" });
    expect(result.isError).toBe(false);
    const calls = work();
    expect(calls[0].args[2]).toMatch(/^mcp-before-import-/);
    expect(calls[1]).toEqual({
      args: ["import-db", "--file", join(tarballs(), "dump.sql"), "--no-progress", "--database", "db"],
      cwd: fake.dir,
      skipHooks: false,
    });
  });

  test.each(["../outside.sql", "/etc/passwd", "missing.sql"])("import rejects %s", async (file) => {
    const result = await destructive.call("ddev_import_db", { ...P, file });
    expect(result.isError).toBe(true);
    expect(work()).toEqual([]);
  });
});

describe("xdebug", () => {
  test("status reads, on needs write; never with --skip-hooks (breaks custom commands)", async () => {
    await read.call("ddev_xdebug", P);
    expect(work()).toEqual([{ args: ["xdebug", "status"], cwd: fake.dir, skipHooks: false }]);

    const denied = await read.call("ddev_xdebug", { ...P, action: "on" });
    expect(denied.isError).toBe(true);
    expect(denied.text).toMatch(/--allow-write/);

    fake.reset();
    await write.call("ddev_xdebug", { ...P, action: "off" });
    expect(work()).toEqual([{ args: ["xdebug", "off"], cwd: fake.dir, skipHooks: false }]);
  });
});

describe("mailpit", () => {
  test("latest returns subject, text and links", async () => {
    const result = await read.call("ddev_mailpit", { ...P, action: "latest" });
    const mail = JSON.parse(result.text) as { subject: string; text: string; links: string[]; from: string };
    expect(mail.subject).toBe("Welcome");
    expect(mail.from).toBe("App <app@example.test>");
    expect(mail.text).toMatch(/confirm here/);
    expect(mail.links).toEqual(["https://app.ddev.site/confirm?token=1&x=2", "https://app.ddev.site/confirm?token=1"]);
    expect(work()[0].args).toEqual([
      "exec",
      "--raw",
      "--",
      "curl",
      "-sS",
      "--fail",
      "--max-time",
      "20",
      "http://127.0.0.1:8025/api/v1/message/latest",
    ]);
    expect(work()[0].skipHooks).toBe(true);
  });

  test("an empty mailbox gives a clear message", async () => {
    process.env.FAKE_DDEV_MAILPIT_EMPTY = "1";
    const result = await read.call("ddev_mailpit", { ...P, action: "latest" });
    expect(result.isError).toBe(true);
    expect(result.text).toBe("The Mailpit mailbox is empty");
  });

  test("list returns summaries", async () => {
    const result = await read.call("ddev_mailpit", { ...P, action: "list", limit: 5 });
    const data = JSON.parse(result.text) as { total: number; messages: { id: string; snippet: string }[] };
    expect(data.total).toBe(1);
    expect(data.messages[0]).toMatchObject({ id: "abc123", snippet: "Hello" });
    expect(work()[0].args.at(-1)).toBe("http://127.0.0.1:8025/api/v1/messages?limit=5");
  });

  test("get validates the id", async () => {
    const result = await read.call("ddev_mailpit", { ...P, action: "get", id: "../messages" });
    expect(result.isError).toBe(true);
    expect(result.text).toMatch(/Invalid message ID/);
    expect(work()).toEqual([]);
    expect((await read.call("ddev_mailpit", { ...P, action: "get" })).text).toMatch(/needs an id/);
  });

  test("delete_all needs write and runs hooks", async () => {
    expect((await read.call("ddev_mailpit", { ...P, action: "delete_all" })).isError).toBe(true);
    expect(work()).toEqual([]);
    await write.call("ddev_mailpit", { ...P, action: "delete_all" });
    expect(work()[0].args.slice(-3)).toEqual(["-X", "DELETE", "http://127.0.0.1:8025/api/v1/messages"]);
    expect(work()[0].skipHooks).toBe(false);
  });

  test("extractLinks ignores non-http links and trailing punctuation", () => {
    expect(extractLinks({ Text: "See https://a.test/x. And http://b.test!", HTML: '<a href="mailto:x@y.z">' })).toEqual([
      "https://a.test/x",
      "http://b.test",
    ]);
  });
});

describe("hooks for existing tools", () => {
  test("SELECT skips hooks, INSERT runs them", async () => {
    await write.call("ddev_db_query", { ...P, query: "SELECT 1" });
    await write.call("ddev_db_query", { ...P, query: "INSERT INTO t VALUES (1)" });
    expect(work().map((c) => c.skipHooks)).toEqual([true, false]);
  });

  test("composer show skips hooks, require runs them; exec runs them", async () => {
    await write.call("ddev_composer_command", { ...P, command: "show" });
    await write.call("ddev_composer_command", { ...P, command: "require foo/bar" });
    await write.call("ddev_exec_command", { ...P, command: "ls" });
    expect(work().map((c) => c.skipHooks)).toEqual([true, false, false]);
  });

  test("project resolution never runs hooks", async () => {
    await write.call("ddev_exec_command", { ...P, command: "ls" });
    const describe = fake.calls().find((c) => c.args[0] === "describe");
    expect(describe?.skipHooks).toBe(true);
  });
});

describe("project config resource template", () => {
  beforeAll(() => {
    mkdirSync(join(fake.dir, ".ddev"), { recursive: true });
    writeFileSync(join(fake.dir, ".ddev", "config.yaml"), "name: demo\ntype: laravel\n");
  });

  test("lists projects and reads a config by name", async () => {
    const { resources } = await read.client.listResources();
    expect(resources.map((r) => r.uri)).toEqual(
      expect.arrayContaining(["ddev://project/fake-one/config", "ddev://project/fake-two/config"])
    );
    const { contents } = await read.client.readResource({ uri: "ddev://project/demo/config" });
    expect((contents[0] as { text: string }).text).toMatch(/type: laravel/);
  });

  test("single-project mode lists only its project and refuses others", async () => {
    const single = await connect({ defaultProjectName: "demo" });
    try {
      const { resources } = await single.client.listResources();
      expect(resources.filter((r) => r.uri.startsWith("ddev://project/")).map((r) => r.uri)).toEqual([
        "ddev://project/demo/config",
      ]);
      await expect(single.client.readResource({ uri: "ddev://project/other/config" })).rejects.toThrow(
        /Access denied/
      );
    } finally {
      await single.close();
    }
  });

  test("an invalid name is rejected", async () => {
    await expect(read.client.readResource({ uri: "ddev://project/bad%3Bname/config" })).rejects.toThrow(
      /Invalid project name/
    );
  });
});
