import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Client, ProtocolError, type CallToolResult } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { STATE_FILE, type LaravelProject, type TestProject } from "./projects.js";

const { projects, laravel } = JSON.parse(readFileSync(STATE_FILE, "utf8")) as {
  projects: TestProject[];
  laravel: LaravelProject;
};
const mysql = projects.find((p) => p.database === "mysql")!;
const SERVER = join(__dirname, "../../dist/index.js");

type Server = Awaited<ReturnType<typeof startServer>>;

/** Start the built server over stdio; waits until the Laravel check is done. */
async function startServer(flags: string[], cwd?: string) {
  const client = new Client({ name: "integration-test", version: "1.0.0" });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [SERVER, ...flags],
      env: process.env as Record<string, string>,
      cwd,
      stderr: "ignore",
    })
  );
  const server = {
    client,
    async names() {
      return (await client.listTools()).tools.map((t) => t.name);
    },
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
  // The tool list is updated asynchronously after start; poll briefly.
  for (let i = 0; i < 50; i++) {
    if ((await server.names()).some((n) => n.startsWith("ddev_laravel_"))) break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return server;
}

const servers: Server[] = [];
async function server(flags: string[], cwd?: string) {
  const s = await startServer(flags, cwd);
  servers.push(s);
  return s;
}

afterAll(async () => {
  for (const s of servers) await s.client.close();
});

describe("read mode in the Laravel project", () => {
  let read: Server;
  beforeAll(async () => {
    read = await server(["--single-project", laravel.name]);
  });

  test("offers the Laravel read tools, but no tinker and no Horizon", async () => {
    const names = await read.names();
    expect(names).toEqual(
      expect.arrayContaining(["ddev_laravel_routes", "ddev_laravel_migrations_status", "ddev_laravel_log", "ddev_laravel_telescope"])
    );
    expect(names).not.toContain("ddev_laravel_tinker");
    expect(names).not.toContain("ddev_laravel_horizon");
  });

  test("routes is structured", async () => {
    const result = await read.call("ddev_laravel_routes");
    expect(result.isError).toBe(false);
    const data = JSON.parse(result.text) as { count: number; routes: { uri: string; method: string }[] };
    expect(data.routes).toEqual(expect.arrayContaining([expect.objectContaining({ uri: "/", method: "GET|HEAD" })]));
    expect(data.count).toBe(data.routes.length);
  });

  test("migrations_status is structured", async () => {
    const result = await read.call("ddev_laravel_migrations_status");
    expect(result.isError).toBe(false);
    const data = JSON.parse(result.text) as { ran: number; pending: number; migrations: { name: string; status: string }[] };
    expect(data.pending).toBe(0);
    expect(data.ran).toBeGreaterThan(2);
    expect(data.migrations).toEqual(
      expect.arrayContaining([expect.objectContaining({ name: "0001_01_01_000000_create_users_table", status: "Ran" })])
    );
  });

  test("log groups the two exceptions with a stack trace", async () => {
    const result = await read.call("ddev_laravel_log");
    expect(result.isError).toBe(false);
    const data = JSON.parse(result.text) as {
      groups: { count: number; exception?: { class: string; message: string }; stack: string[] }[];
    };
    const boom = data.groups.find((g) => g.exception?.message === "it-boom");
    expect(boom).toMatchObject({ count: 2, exception: { class: "RuntimeException" } });
    expect(boom?.stack.length).toBeGreaterThan(0);
  });

  test("config masks the database password", async () => {
    const result = await read.call("ddev_laravel_config", { key: "database.connections.mariadb" });
    expect(result.isError).toBe(false);
    expect(JSON.parse(result.text)).toMatchObject({ host: "db", password: "********" });
  });

  test("about, models, schedule, failed_jobs and telescope answer", async () => {
    const about = await read.call("ddev_laravel_about", { only: "drivers" });
    expect(JSON.parse(about.text)).toMatchObject({ drivers: { database: "mariadb" } });
    expect(JSON.parse((await read.call("ddev_laravel_models")).text)).toMatchObject({ models: ["App\\Models\\User"] });
    const user = await read.call("ddev_laravel_models", { model: "User" });
    expect(user.isError).toBe(false);
    expect(user.text).toMatch(/"users"/);
    expect((await read.call("ddev_laravel_schedule")).isError).toBe(false);
    expect(JSON.parse((await read.call("ddev_laravel_failed_jobs")).text)).toEqual({ count: 0, jobs: [] });
    const telescope = await read.call("ddev_laravel_telescope", { limit: 5 });
    expect(telescope.isError).toBe(false);
    expect((JSON.parse(telescope.text) as { entries: unknown[] }).entries.length).toBeGreaterThan(0);
  });
});

describe("write and destructive mode", () => {
  test("tinker runs User::count()", async () => {
    const write = await server(["--single-project", laravel.name, "--allow-write"]);
    const result = await write.call("ddev_laravel_tinker", { code: "User::count()" });
    expect(result).toEqual({ isError: false, text: "=> 1" });

    const slow = await write.call("ddev_laravel_tinker", { code: "sleep(10); 1", timeout_seconds: 2 });
    expect(slow.isError).toBe(true);
    expect(slow.text).toMatch(/did not finish within 2 s/);

    const tests = await write.call("ddev_laravel_test", { filter: "ExampleTest" });
    expect(tests.isError).toBe(false);
    expect(tests.text).toMatch(/passed/i);
    expect((await write.call("ddev_laravel_cache_clear")).isError).toBe(false);
    const pint = await write.call("ddev_laravel_pint", { test: true, paths: ["app"] });
    expect(pint.text).toMatch(/"result"|"files"/);

    const fresh = await write.call("ddev_laravel_migrate", { action: "fresh" });
    expect(fresh.isError).toBe(true);
    expect(fresh.text).toMatch(/--allow-destructive/);
  });

  test(
    "migrate fresh takes a safety snapshot first",
    async () => {
      const destructive = await server(["--single-project", laravel.name, "--allow-destructive"]);
      const result = await destructive.call("ddev_laravel_migrate", { action: "fresh", seed: true });
      expect(result.isError).toBe(false);
      const snapshot = /Safety snapshot: (\S+)/.exec(result.text)?.[1];
      expect(snapshot).toMatch(/^mcp-before-migrate-fresh-/);
      const list = await destructive.call("ddev_snapshot_list");
      expect(list.text).toContain(snapshot);
      const count = await destructive.call("ddev_laravel_tinker", { code: "User::count()" });
      expect(count.text).toBe("=> 1");
    },
    600_000
  );
});

describe("non-Laravel projects", () => {
  test("a single non-Laravel project has no Laravel tools", async () => {
    const s = await startServer(["--single-project", mysql.name, "--allow-write"]);
    servers.push(s);
    expect((await s.names()).filter((n) => n.startsWith("ddev_laravel_"))).toEqual([]);
  });

  test("a server started inside a non-Laravel project has no Laravel tools", async () => {
    const s = await startServer(["--allow-write"], mysql.path);
    servers.push(s);
    expect((await s.names()).filter((n) => n.startsWith("ddev_laravel_"))).toEqual([]);
  });

  test("calling a Laravel tool on a non-Laravel project fails clearly", async () => {
    const s = await server(["--allow-write"], laravel.path);
    expect(await s.names()).toContain("ddev_laravel_routes");
    const result = await s.call("ddev_laravel_routes", { project_name: mysql.name });
    expect(result.isError).toBe(true);
    expect(result.text).toMatch(/is not a Laravel project/);
  });
});
