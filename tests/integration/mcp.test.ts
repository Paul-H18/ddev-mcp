import { existsSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client, ProtocolError, type CallToolResult } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { STATE_FILE, type TestProject } from "./projects.js";

const { projects, hookMarker } = JSON.parse(readFileSync(STATE_FILE, "utf8")) as {
  projects: TestProject[];
  hookMarker: string;
};
const mysql = projects.find((p) => p.database === "mysql")!;
const pg = projects.find((p) => p.database === "postgres")!;
const SERVER = join(__dirname, "../../dist/index.js");
const MARKER = join(tmpdir(), `ddev-mcp-it-pwned-${process.pid}`);

/** Start the built server over real stdio, like an MCP client would. */
async function startServer(flags: string[] = []) {
  const client = new Client({ name: "integration-test", version: "1.0.0" });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [SERVER, ...flags],
      env: process.env as Record<string, string>,
      stderr: "ignore",
    })
  );
  return {
    client,
    async call(name: string, args: Record<string, unknown> = {}) {
      let result: CallToolResult;
      try {
        result = (await client.callTool({ name, arguments: args })) as CallToolResult;
      } catch (error) {
        // SDK 2: unknown or disabled tools are a protocol error, not an isError result.
        if (error instanceof ProtocolError) return { isError: true, text: error.message };
        throw error;
      }
      const text = result.content.map((c) => (c.type === "text" ? c.text : "")).join("\n");
      return { isError: result.isError === true, text };
    },
  };
}

type Server = Awaited<ReturnType<typeof startServer>>;
let readOnly: Server;
let writable: Server;

beforeAll(async () => {
  rmSync(MARKER, { force: true });
  readOnly = await startServer();
  writable = await startServer(["--allow-write"]);
});

afterAll(async () => {
  await readOnly.client.close();
  await writable.client.close();
  rmSync(MARKER, { force: true });
});

test("tools/list follows the access level", async () => {
  // Laravel tools depend on the projects on this machine; laravel.test.ts covers them.
  const names = async (server: Server) =>
    (await server.client.listTools()).tools.map((t) => t.name).filter((n) => !n.startsWith("ddev_laravel_"));
  const read = await names(readOnly);
  expect(read).toHaveLength(13);
  expect(read).toEqual(expect.arrayContaining(["ddev_db_query", "ddev_logs", "ddev_mailpit", "ddev_snapshot_list"]));
  expect(read).not.toEqual(expect.arrayContaining(["ddev_exec_command"]));
  expect(read).not.toContain("ddev_start_project");

  const write = await names(writable);
  expect(write).toHaveLength(19);
  expect(write).toEqual(expect.arrayContaining(["ddev_exec_command", "ddev_start_project", "ddev_snapshot_create"]));
  expect(write).not.toContain("ddev_snapshot_restore");
  expect(write).not.toContain("ddev_import_db");
});

test("annotations arrive over stdio and follow the access level", async () => {
  const readHint = async (server: Server) => {
    const { tools } = await server.client.listTools();
    return Object.fromEntries(tools.map((t) => [t.name, t.annotations?.readOnlyHint]));
  };
  expect(await readHint(readOnly)).toMatchObject({ ddev_db_query: true, ddev_project_status: true });
  expect(await readHint(writable)).toMatchObject({
    ddev_db_query: false,
    ddev_exec_command: false,
    ddev_project_status: true,
  });
});

test("exec is not available in read mode", async () => {
  const result = await readOnly.call("ddev_exec_command", { project_name: mysql.name, command: "true" });
  expect(result.isError).toBe(true);
  expect(result.text).toContain("ddev_exec_command");
});

test("lists the test projects", async () => {
  const result = await readOnly.call("ddev_list_projects");
  expect(result.text).toContain(mysql.name);
  expect(result.text).toContain(pg.name);
});

test("reports project status and database type", async () => {
  const result = await readOnly.call("ddev_project_status", { project_name: pg.name });
  expect(result.isError).toBe(false);
  expect(result.text).toMatch(/"status": "running"/);
  expect(result.text).toMatch(/"type": "postgres"/);
});

describe.each([mysql, pg])("$database", (project) => {
  test("SELECT returns seeded rows", async () => {
    const result = await readOnly.call("ddev_db_query", {
      project_name: project.name,
      query: "SELECT name FROM items ORDER BY id",
    });
    expect(result.isError).toBe(false);
    expect(result.text).toContain(`(${project.database})`);
    expect(result.text).toContain("alpha");
    expect(result.text).toContain("beta");
  });

  test("INSERT is blocked without --allow-write", async () => {
    const result = await readOnly.call("ddev_db_query", {
      project_name: project.name,
      query: "INSERT INTO items VALUES (9, 'blocked')",
    });
    expect(result.isError).toBe(true);
    expect(result.text).toMatch(/Query not allowed/);
  });

  test("INSERT works with --allow-write", async () => {
    const insert = await writable.call("ddev_db_query", {
      project_name: project.name,
      query: `INSERT INTO items VALUES (3, 'gamma-${project.database}')`,
    });
    expect(insert.isError).toBe(false);

    const select = await readOnly.call("ddev_db_query", {
      project_name: project.name,
      query: "SELECT name FROM items WHERE id = 3",
    });
    expect(select.text).toContain(`gamma-${project.database}`);
  });

  test("UPDATE works with --allow-write", async () => {
    const update = await writable.call("ddev_db_query", {
      project_name: project.name,
      query: `UPDATE items SET name = 'delta-${project.database}' WHERE id = 3`,
    });
    expect(update.isError).toBe(false);

    const select = await readOnly.call("ddev_db_query", {
      project_name: project.name,
      query: "SELECT name FROM items WHERE id = 3",
    });
    expect(select.text).toContain(`delta-${project.database}`);
  });

  test("a write hidden in a function is rejected by the database in read mode", async () => {
    const result = await readOnly.call("ddev_db_query", { project_name: project.name, query: "SELECT bump()" });
    expect(result.isError).toBe(true);
    expect(result.text).toMatch(/read[- ]only/i);
    await expectFirstRowUnchanged(project.name);
  });

  test("DROP TABLE needs --allow-destructive", async () => {
    const create = await writable.call("ddev_db_query", {
      project_name: project.name,
      query: "CREATE TABLE scratch (id INT)",
    });
    expect(create.isError).toBe(false);

    const denied = await writable.call("ddev_db_query", { project_name: project.name, query: "DROP TABLE scratch" });
    expect(denied.isError).toBe(true);
    expect(denied.text).toMatch(/--allow-destructive/);

    const destructive = await startServer(["--allow-destructive"]);
    try {
      const dropped = await destructive.call("ddev_db_query", {
        project_name: project.name,
        query: "DROP TABLE scratch",
      });
      expect(dropped.isError).toBe(false);
    } finally {
      await destructive.client.close();
    }
  });

  test("shell payload in a query stays a SQL string", async () => {
    const result = await readOnly.call("ddev_db_query", {
      project_name: project.name,
      query: `SELECT '$(touch ${MARKER})' AS payload`,
    });
    expect(result.isError).toBe(false);
    expect(result.text).toContain(`$(touch ${MARKER})`);
    expect(existsSync(MARKER)).toBe(false);
  });
});

async function expectFirstRowUnchanged(projectName: string) {
  const check = await readOnly.call("ddev_db_query", {
    project_name: projectName,
    query: "SELECT name FROM items WHERE id = 1",
  });
  expect(check.text).toContain("alpha");
  expect(check.text).not.toMatch(/bumped|hacked/);
}

test("postgres: an UPDATE inside a CTE passes the regex but the database rejects it", async () => {
  const result = await readOnly.call("ddev_db_query", {
    project_name: pg.name,
    query: "WITH x AS (UPDATE items SET name = 'hacked' WHERE id = 1 RETURNING id) SELECT * FROM x",
  });
  expect(result.isError).toBe(true);
  expect(result.text).toMatch(/read-only transaction/);
  await expectFirstRowUnchanged(pg.name);
});

test("postgres meta command \\dt works", async () => {
  const result = await readOnly.call("ddev_db_query", { project_name: pg.name, query: "\\dt" });
  expect(result.isError).toBe(false);
  expect(result.text).toContain("items");
});

test("exec runs in the container shell (pipes work)", async () => {
  const result = await writable.call("ddev_exec_command", {
    project_name: mysql.name,
    command: "echo hello | tr a-z A-Z && test -f /.dockerenv && echo in-container",
  });
  expect(result.isError).toBe(false);
  expect(result.text).toContain("HELLO");
  expect(result.text).toContain("in-container");
});

test("exec payload never reaches the host", async () => {
  await writable.call("ddev_exec_command", { project_name: mysql.name, command: `touch ${MARKER}` });
  expect(existsSync(MARKER)).toBe(false);
});

test("composer runs in the named project", async () => {
  const result = await readOnly.call("ddev_composer_command", { project_name: pg.name, command: "--version" });
  expect(result.isError).toBe(false);
  expect(result.text).toMatch(/Composer version/);
});

test("composer write subcommands need --allow-write", async () => {
  const result = await readOnly.call("ddev_composer_command", { project_name: pg.name, command: "require foo/bar" });
  expect(result.isError).toBe(true);
  expect(result.text).toMatch(/--allow-write/);
});

test("invalid project names are rejected", async () => {
  const result = await writable.call("ddev_exec_command", {
    project_name: `${mysql.name}; touch ${MARKER}`,
    command: "true",
  });
  expect(result.isError).toBe(true);
  expect(result.text).toMatch(/Invalid project name/);
  expect(existsSync(MARKER)).toBe(false);
});

test("single-project mode is limited to its project", async () => {
  const single = await startServer(["--single-project", mysql.name]);
  try {
    const { tools } = await single.client.listTools();
    expect(tools.map((t) => t.name)).not.toContain("ddev_list_projects");

    expect(tools.every((t) => !Object.keys(t.inputSchema.properties ?? {}).includes("project_name"))).toBe(true);

    const denied = await single.call("ddev_db_query", { project_name: pg.name, query: "SELECT 1" });
    expect(denied.isError).toBe(true);

    const own = await single.call("ddev_db_query", { query: "SELECT name FROM items WHERE id = 1" });
    expect(own.text).toContain("(mysql)");
    expect(own.text).toContain("alpha");
  } finally {
    await single.client.close();
  }
});

// ---------------------------------------------------------------- Phase 3 ---

const LONG = 600_000;

async function value(server: Server, projectName: string, id: number) {
  const result = await server.call("ddev_db_query", {
    project_name: projectName,
    query: `SELECT name FROM items WHERE id = ${id}`,
  });
  expect(result.isError).toBe(false);
  return result.text;
}

describe("DDEV hooks", () => {
  test("a read skips hooks, a write runs them", async () => {
    rmSync(hookMarker, { force: true });
    const select = await readOnly.call("ddev_db_query", { project_name: mysql.name, query: "SELECT 1" });
    expect(select.isError).toBe(false);
    expect(existsSync(hookMarker)).toBe(false);

    const exec = await writable.call("ddev_exec_command", { project_name: mysql.name, command: "true" });
    expect(exec.isError).toBe(false);
    expect(existsSync(hookMarker)).toBe(true);
  });
});

describe.each([mysql, pg])("$database introspection", (project) => {
  test("list tables, describe a table, list databases", async () => {
    const tables = await readOnly.call("ddev_db_list_tables", { project_name: project.name });
    expect(tables.isError).toBe(false);
    expect(tables.text).toContain("items");

    const table = await readOnly.call("ddev_db_describe_table", { project_name: project.name, table: "items" });
    expect(table.isError).toBe(false);
    expect(table.text).toContain("name");

    const dbs = await readOnly.call("ddev_db_list_databases", { project_name: project.name });
    expect(dbs.isError).toBe(false);
    expect(dbs.text).toMatch(/\bdb\b/);
  });
});

test("logs and services", async () => {
  const logs = await readOnly.call("ddev_logs", { project_name: pg.name, tail: 20 });
  expect(logs.isError).toBe(false);
  expect(logs.text.length).toBeGreaterThan(0);

  const services = await readOnly.call("ddev_describe_services", { project_name: pg.name });
  expect(services.isError).toBe(false);
  const names = (JSON.parse(services.text) as { services: { name: string }[] }).services.map((s) => s.name);
  expect(names).toEqual(expect.arrayContaining(["web", "db"]));

  const exec = await writable.call("ddev_exec_service", {
    project_name: pg.name,
    service: "db",
    command: "echo from-$(hostname | cut -c1-4)",
  });
  expect(exec.isError).toBe(false);
  expect(exec.text).toMatch(/from-/);
});

test("xdebug status, on, off", async () => {
  expect((await readOnly.call("ddev_xdebug", { project_name: pg.name, action: "on" })).isError).toBe(true);
  const on = await writable.call("ddev_xdebug", { project_name: pg.name, action: "on" });
  expect(on.isError).toBe(false);
  const status = await readOnly.call("ddev_xdebug", { project_name: pg.name });
  expect(status.text).toMatch(/enabled/i);
  const off = await writable.call("ddev_xdebug", { project_name: pg.name, action: "off" });
  expect(off.isError).toBe(false);
  expect((await readOnly.call("ddev_xdebug", { project_name: pg.name })).text).toMatch(/disabled/i);
});

test("mailpit returns a mail sent in the test", async () => {
  await writable.call("ddev_mailpit", { project_name: pg.name, action: "delete_all" });
  const send = await writable.call("ddev_exec_command", {
    project_name: pg.name,
    command:
      "php -r 'mail(\"user@example.test\", \"IT subject\", \"Hello from the test: https://example.test/confirm?token=42\");'",
  });
  expect(send.isError).toBe(false);

  let latest = { isError: true, text: "" };
  for (let i = 0; i < 10 && latest.isError; i++) {
    latest = await readOnly.call("ddev_mailpit", { project_name: pg.name, action: "latest" });
    if (latest.isError) await new Promise((r) => setTimeout(r, 500));
  }
  expect(latest.isError).toBe(false);
  const mail = JSON.parse(latest.text) as { subject: string; text: string; links: string[]; to: string[] };
  expect(mail.subject).toBe("IT subject");
  expect(mail.text).toContain("Hello from the test");
  expect(mail.links).toContain("https://example.test/confirm?token=42");
  expect(mail.to.join()).toContain("user@example.test");

  const list = await readOnly.call("ddev_mailpit", { project_name: pg.name, action: "list" });
  expect(list.text).toContain("IT subject");

  expect((await readOnly.call("ddev_mailpit", { project_name: pg.name, action: "delete_all" })).isError).toBe(true);
  expect((await writable.call("ddev_mailpit", { project_name: pg.name, action: "delete_all" })).isError).toBe(false);
  const empty = JSON.parse((await readOnly.call("ddev_mailpit", { project_name: pg.name, action: "list" })).text) as {
    total: number;
  };
  expect(empty.total).toBe(0);
});

test(
  "postgres: export to .tarballs, change a row, import restores it",
  async () => {
    const before = await value(readOnly, pg.name, 2);
    const exported = await readOnly.call("ddev_export_db", { project_name: pg.name, file: "it.sql.gz" });
    expect(exported.isError).toBe(false);
    expect(existsSync(join(pg.path, ".tarballs", "it.sql.gz"))).toBe(true);

    const again = await readOnly.call("ddev_export_db", { project_name: pg.name, file: "it.sql.gz" });
    expect(again.isError).toBe(true);

    await writable.call("ddev_db_query", { project_name: pg.name, query: "UPDATE items SET name = 'changed' WHERE id = 2" });
    expect(await value(readOnly, pg.name, 2)).toContain("changed");

    const denied = await writable.call("ddev_import_db", { project_name: pg.name, file: ".tarballs/it.sql.gz" });
    expect(denied.isError).toBe(true);
    expect(denied.text).toContain("ddev_import_db");

    const destructive = await startServer(["--allow-destructive"]);
    try {
      const imported = await destructive.call("ddev_import_db", {
        project_name: pg.name,
        file: ".tarballs/it.sql.gz",
      });
      expect(imported.isError).toBe(false);
      expect(imported.text).toMatch(/Safety snapshot: mcp-before-import-/);
    } finally {
      await destructive.client.close();
    }
    expect(await value(readOnly, pg.name, 2)).toBe(before);
  },
  LONG
);

test(
  "mysql: stop, start, snapshot, change, restore — the change is gone",
  async () => {
    const stop = await writable.call("ddev_stop_project", { project_name: mysql.name });
    expect(stop.isError).toBe(false);
    expect((await readOnly.call("ddev_project_status", { project_name: mysql.name })).text).toMatch(
      /"status": "stopped"/
    );

    const start = await writable.call("ddev_start_project", { project_name: mysql.name });
    expect(start.isError).toBe(false);
    expect((await readOnly.call("ddev_project_status", { project_name: mysql.name })).text).toMatch(
      /"status": "running"/
    );

    const created = await writable.call("ddev_snapshot_create", { project_name: mysql.name, name: "it-base" });
    expect(created.isError).toBe(false);
    expect((await readOnly.call("ddev_snapshot_list", { project_name: mysql.name })).text).toContain("it-base");

    const original = await value(readOnly, mysql.name, 2);
    await writable.call("ddev_db_query", {
      project_name: mysql.name,
      query: "UPDATE items SET name = 'changed' WHERE id = 2",
    });
    expect(await value(readOnly, mysql.name, 2)).toContain("changed");

    const destructive = await startServer(["--allow-destructive"]);
    try {
      const restored = await destructive.call("ddev_snapshot_restore", { project_name: mysql.name, name: "it-base" });
      expect(restored.isError).toBe(false);
      expect(await value(readOnly, mysql.name, 2)).toBe(original);

      // The safety snapshot holds the changed state and is now the latest.
      const list = await readOnly.call("ddev_snapshot_list", { project_name: mysql.name });
      expect(list.text).toMatch(/mcp-before-restore-/);
      const latest = await destructive.call("ddev_snapshot_restore", {
        project_name: mysql.name,
        latest: true,
        skip_snapshot: true,
      });
      expect(latest.isError).toBe(false);
      expect(latest.text).toMatch(/mcp-before-restore-/);
      expect(await value(readOnly, mysql.name, 2)).toContain("changed");
    } finally {
      await destructive.client.close();
    }
  },
  LONG
);

