import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:https";
import { join } from "node:path";
import { Client, ProtocolError, type CallToolResult } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { STATE_FILE, type NodeProject, type TestProject } from "./projects.js";

const { projects, node } = JSON.parse(readFileSync(STATE_FILE, "utf8")) as {
  projects: TestProject[];
  node: { next: NodeProject; nuxt: NodeProject };
};
const { next, nuxt } = node;
const SERVER = join(__dirname, "../../dist/index.js");
const LONG = 600_000;

/** Start the built server for one project; waits until the Node check is done. */
async function startServer(project: string, ...flags: string[]) {
  const client = new Client({ name: "integration-test", version: "1.0.0" });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [SERVER, "--single-project", project, ...flags],
      env: process.env as Record<string, string>,
      stderr: "ignore",
    })
  );
  const names = async () => (await client.listTools()).tools.map((t) => t.name);
  for (let i = 0; i < 50 && !(await names()).some((n) => n.startsWith("ddev_node_")); i++) {
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return {
    client,
    names,
    async call(name: string, args: Record<string, unknown> = {}) {
      let result: CallToolResult;
      try {
        result = (await client.callTool({ name, arguments: args }, { timeout: LONG })) as CallToolResult;
      } catch (error) {
        if (error instanceof ProtocolError) return { isError: true, text: error.message };
        throw error;
      }
      const text = result.content.map((c) => (c.type === "text" ? c.text : "")).join("\n");
      return { isError: result.isError === true, text };
    },
    /** Call a tool that must succeed and return its JSON. */
    async json(name: string, args: Record<string, unknown> = {}) {
      const result = await this.call(name, args);
      if (result.isError) throw new Error(`${name}: ${result.text}`);
      return JSON.parse(result.text) as Record<string, unknown> & { notes: string[] };
    },
  };
}

type Server = Awaited<ReturnType<typeof startServer>>;

/** GET over the DDEV router from the host; the first request may have to compile the page. */
function get(url: string): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    // DDEV's local certificate is not in Node's trust store.
    const req = request(url, { rejectUnauthorized: false, timeout: 60_000 }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (chunk: string) => (body += chunk));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body }));
    });
    req.on("timeout", () => req.destroy(new Error(`timeout: ${url}`)));
    req.on("error", reject);
    req.end();
  });
}

const isUp = (url: string, text: string) => get(url).then((r) => r.status === 200 && r.body.includes(text), () => false);

async function waitFor(url: string, text: string): Promise<boolean> {
  for (let i = 0; i < 20; i++) {
    if (await isUp(url, text)) return true;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  return false;
}

describe("Next.js (npm, no daemon)", () => {
  let read: Server;
  let write: Server;
  beforeAll(async () => {
    read = await startServer(next.name);
    write = await startServer(next.name, "--allow-write");
  });
  afterAll(async () => {
    await read.client.close();
    await write.client.close();
    rmSync(join(next.path, ".ddev", "config.node-dev.yaml"), { force: true });
  });

  test("read mode offers the read tools only", async () => {
    const names = await read.names();
    expect(names).toEqual(expect.arrayContaining(["ddev_node_info", "ddev_node_typecheck", "ddev_node_dev_server"]));
    for (const name of ["ddev_node_run_script", "ddev_node_install", "ddev_node_add", "ddev_node_build"]) expect(names).not.toContain(name);
  });

  test("info recognises framework and package manager", async () => {
    expect(await read.json("ddev_node_info")).toMatchObject({
      framework: "next",
      version: expect.stringMatching(/^16\./) as string,
      package_manager: "npm",
      package_manager_source: "package-lock.json",
      router: "app",
    });
  });

  test("routes", async () => {
    expect(await read.json("ddev_node_routes")).toMatchObject({
      count: 3,
      routes: [{ path: "/" }, { path: "/api/health", methods: ["GET", "POST"] }, { path: "/blog/[slug]" }],
    });
  });

  test("typecheck reports the built-in error with file and line and leaves no file behind", async () => {
    rmSync(join(next.path, "tsconfig.tsbuildinfo"), { force: true });
    expect(await read.json("ddev_node_typecheck")).toMatchObject({
      errors: 1,
      findings: [{ file: "broken.ts", line: 2, column: 14, rule: "TS2322" }],
    });
    expect(existsSync(join(next.path, "tsconfig.tsbuildinfo"))).toBe(false);
  });

  test("lint and outdated", async () => {
    expect(await read.json("ddev_node_lint", { paths: ["lint-me.mjs"] })).toMatchObject({
      errors: 1,
      findings: [{ file: "lint-me.mjs", line: 1, rule: "no-unused-vars" }],
    });
    const outdated = await read.call("ddev_node_outdated");
    expect(outdated.isError).toBe(false);
    expect(JSON.parse(outdated.text)).toHaveProperty("packages");
  });

  test(
    "run_script passes arguments literally, build reports the type error",
    async () => {
      const payload = "$(id) `id`; id && id";
      const hello = await write.call("ddev_node_run_script", { script: "hello", args: ["a b", payload] });
      expect(hello.isError).toBe(false);
      expect(hello.text.trimEnd().endsWith(`hello from script a b|${payload}`)).toBe(true);

      const build = await write.call("ddev_node_build");
      expect(build.isError).toBe(true);
      expect(build.text).toMatch(/Build failed[\s\S]*broken\.ts/);
      const broken = join(next.path, "broken.ts");
      const source = readFileSync(broken, "utf8");
      rmSync(broken);
      try {
        expect((await write.call("ddev_node_build")).text).toMatch(/^Build succeeded/);
      } finally {
        writeFileSync(broken, source);
      }
    },
    LONG
  );

  test("the dev server runs in the background and is stopped with all its processes", async () => {
    const started = await write.json("ddev_node_dev_server", { action: "start", port: 4100 });
    expect(started).toMatchObject({ running: true, port: 4100, listening_on: ["0.0.0.0:4100"] });
    expect(started.managed_by).toMatch(/^background process \d+$/);
    // A second start finds the first one, also without the port.
    expect(await write.json("ddev_node_dev_server", { action: "start" })).toMatchObject({ managed_by: started.managed_by, port: 4100 });
    const restarted = await write.json("ddev_node_dev_server", { action: "restart" });
    expect(restarted).toMatchObject({ running: true, port: 4100 });
    expect(restarted.managed_by).not.toBe(started.managed_by);
    expect((await read.call("ddev_node_dev_log")).text).toMatch(/Source: background process[\s\S]*Next\.js/);
    expect(await write.json("ddev_node_dev_server", { action: "stop" })).toMatchObject({ running: false, managed_by: "none" });
    const left = await write.call("ddev_exec_command", { command: "pgrep -cf '[n]ext dev' || true" });
    expect(left.text).toMatch(/\n0\s*$/);
  });

  test(
    "configure gives it a daemon and a DDEV URL",
    async () => {
      const preview = await read.call("ddev_node_dev_server", { action: "configure" });
      expect(preview.text).toMatch(/not written[\s\S]*https_port: 3000/);
      await write.json("ddev_node_dev_server", { action: "start", port: 4100 });
      expect((await write.call("ddev_node_dev_server", { action: "configure", write: true })).isError).toBe(false);
      // The daemon is not active yet, so the background process goes on.
      expect(await write.json("ddev_node_dev_server", { action: "restart" })).toMatchObject({ running: true, port: 4100 });
      await write.json("ddev_node_dev_server", { action: "stop" });
      expect((await read.json("ddev_node_dev_server")).notes.join("\n")).toMatch(/daemon 'node-dev' is in the DDEV config but not active yet/);
      expect((await write.call("ddev_restart_project")).isError).toBe(false);

      // The daemon starts with the project; start only waits for the port.
      const status = await write.json("ddev_node_dev_server", { action: "start" });
      expect(status).toMatchObject({ running: true, managed_by: "DDEV daemon 'node-dev'", notes: [] });
      expect(status.url).toMatch(/^https:\/\/ddev-mcp-it-next\..*:3000$/);
      expect(await waitFor(String(status.url), "it-next home")).toBe(true);

      expect(await write.json("ddev_node_dev_server", { action: "stop" })).toMatchObject({ running: false, daemon_state: "STOPPED" });
      expect(await isUp(String(status.url), "it-next home")).toBe(false);
    },
    LONG
  );
});

describe("Nuxt (pnpm, DDEV daemon)", () => {
  let read: Server;
  let write: Server;
  beforeAll(async () => {
    read = await startServer(nuxt.name);
    write = await startServer(nuxt.name, "--allow-write");
  });
  afterAll(async () => {
    await read.client.close();
    await write.client.close();
  });

  test("info recognises framework and package manager", async () => {
    expect(await read.json("ddev_node_info")).toMatchObject({
      framework: "nuxt",
      version: expect.stringMatching(/^4\./) as string,
      package_manager: "pnpm",
      package_manager_source: expect.stringMatching(/^packageManager: pnpm@/) as string,
    });
  });

  test("routes", async () => {
    expect(await read.json("ddev_node_routes")).toMatchObject({
      routes: [{ path: "/" }, { path: "/api/health", kind: "api", methods: ["GET"] }, { path: "/users/[id]" }],
    });
  });

  test("typecheck follows the references and finds the error in the .vue file", async () => {
    expect(await read.json("ddev_node_typecheck")).toMatchObject({
      checked: [".nuxt/tsconfig.app.json", ".nuxt/tsconfig.server.json"],
      errors: 1,
      findings: [{ file: "app/pages/users/[id].vue", line: 2, rule: "TS2322" }],
    });
  });

  test("the daemon is restarted, reachable at the main URL, logged and stopped", async () => {
    const status = await write.json("ddev_node_dev_server", { action: "restart" });
    expect(status).toMatchObject({ running: true, managed_by: "DDEV daemon 'nuxt-dev'", daemon_state: "RUNNING", notes: [] });
    expect(status.url).toMatch(/^https:\/\/ddev-mcp-it-nuxt\.[^:]+$/);
    expect(await waitFor(String(status.url), "it-nuxt home")).toBe(true);
    expect((await read.call("ddev_node_dev_log")).text).toMatch(/'nuxt-dev'[\s\S]*Nuxt 4/);
    expect(await write.json("ddev_node_dev_server", { action: "stop" })).toMatchObject({ running: false });
    expect(await isUp(String(status.url), "it-nuxt home")).toBe(false);
  });

  test(
    "add and install use pnpm; a stopped project is not started",
    async () => {
      const before = readFileSync(join(nuxt.path, "package.json"), "utf8");
      try {
        const added = await write.call("ddev_node_add", { packages: ["is-odd@3.0.1"], dev: true });
        expect(added.text).toMatch(/^pnpm add --save-dev is-odd@3\.0\.1/);
        expect(added.isError).toBe(false);
        expect(JSON.parse(readFileSync(join(nuxt.path, "package.json"), "utf8"))).toMatchObject({ devDependencies: { "is-odd": "3.0.1" } });
        expect((await write.call("ddev_node_install", { frozen: true })).isError).toBe(false);
      } finally {
        writeFileSync(join(nuxt.path, "package.json"), before);
        await write.call("ddev_node_install");
      }

      await write.call("ddev_stop_project");
      const refused = await read.call("ddev_node_typecheck");
      expect(refused.text).toMatch(/not running/);
      expect((await read.call("ddev_project_status")).text).toMatch(/stopped/);
      await write.call("ddev_start_project");
    },
    LONG
  );
});

test("a project without a frontend has no Node tools", async () => {
  const server = await startServer(projects[0].name, "--allow-write");
  expect((await server.names()).filter((n) => n.startsWith("ddev_node_"))).toEqual([]);
  await server.client.close();
});
