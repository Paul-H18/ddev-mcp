import { readFileSync } from "node:fs";
import { join } from "node:path";
import { installFakeDdev, type FakeDdev } from "./helpers/fake-ddev.js";
import { connect } from "./helpers/client.js";
import { VERSION } from "../../src/version.js";
import { DESTRUCTIVE_TOOLS, READ_TOOLS, WRITE_TOOLS } from "./helpers/tool-lists.js";

let fake: FakeDdev;

beforeAll(() => {
  fake = installFakeDdev();
});

afterAll(() => fake.cleanup());

beforeEach(() => fake.reset());

async function toolNames(config = {}) {
  const mcp = await connect(config);
  const { tools } = await mcp.client.listTools();
  await mcp.close();
  return tools.map((t) => t.name).sort();
}

test("VERSION matches package.json", () => {
  const pkg = JSON.parse(readFileSync(join(__dirname, "../../package.json"), "utf8")) as { version: string };
  expect(VERSION).toBe(pkg.version);
});

test("read mode offers only tools that can read", async () => {
  expect(await toolNames()).toEqual(READ_TOOLS);
});

test("write mode adds the write tools", async () => {
  expect(await toolNames({ allowWriteOperations: true })).toEqual(WRITE_TOOLS);
});

test("destructive mode offers all tools", async () => {
  expect(await toolNames({ allowDestructiveOperations: true })).toEqual(DESTRUCTIVE_TOOLS);
});

test("single-project mode hides ddev_list_projects", async () => {
  expect(await toolNames({ defaultProjectName: "demo" })).not.toContain("ddev_list_projects");
});

test("allowed-commands limits the tool list", async () => {
  expect(await toolNames({ allowedCommands: ["ddev_project_status"] })).toEqual(["ddev_project_status"]);
});

test("a tool that is not enabled cannot be called", async () => {
  const mcp = await connect({ allowedCommands: ["ddev_project_status"] });
  const result = await mcp.call("ddev_exec_command", { command: "ls" });
  expect(result.isError).toBe(true);
  await mcp.close();
  expect(fake.calls()).toEqual([]);
});

test("single-project mode rejects other projects and uses the configured one", async () => {
  const mcp = await connect({ defaultProjectName: "demo" });

  const denied = await mcp.call("ddev_project_status", { project_name: "other" });
  expect(denied.isError).toBe(true);
  expect(denied.text).toMatch(/project_name/);
  expect(fake.calls()).toEqual([]);

  const allowed = await mcp.call("ddev_project_status", {});
  expect(allowed.isError).toBe(false);
  expect(fake.calls()[0].args).toEqual(["describe", "-j", "demo"]);
  await mcp.close();
});

test("single-project mode rejects an invalid configured name at startup", async () => {
  await expect(connect({ defaultProjectName: "bad;name" })).rejects.toThrow(/Invalid project name/);
});

test("ddev failures come back as isError with the ddev message", async () => {
  const mcp = await connect({ allowWriteOperations: true });
  const result = await mcp.call("ddev_exec_command", { command: "FAIL" });
  expect(result.isError).toBe(true);
  expect(result.text).toMatch(/simulated failure/);

  const missing = await mcp.call("ddev_exec_command", { command: "ls", project_name: "missing" });
  expect(missing.isError).toBe(true);
  expect(missing.text).toMatch(/Project 'missing' not found/);
  await mcp.close();
});

test("composer runs in the named project (cwd = project root)", async () => {
  const mcp = await connect();
  await mcp.call("ddev_composer_command", { command: "--version", project_name: "demo" });
  const calls = fake.calls();
  expect(calls[0].args).toEqual(["describe", "-j", "demo"]);
  expect(calls[1]).toEqual({
    args: ["composer", "--no-plugins", "--no-scripts", "--version"],
    cwd: fake.dir,
    skipHooks: true,
  });
  await mcp.close();
});

test("list and status parse ddev JSON output", async () => {
  const mcp = await connect();
  const list = await mcp.call("ddev_list_projects");
  expect(list.text).toMatch(/Found 2 DDEV projects/);
  expect(list.text).toMatch(/fake-one \(running\)/);

  const status = await mcp.call("ddev_project_status", { project_name: "demo" });
  expect(status.text).toMatch(/"name": "demo"/);
  await mcp.close();
});

test("write queries are blocked in read-only mode before ddev is called", async () => {
  const mcp = await connect();
  const result = await mcp.call("ddev_db_query", { query: "DELETE FROM users", project_name: "demo" });
  expect(result.isError).toBe(true);
  expect(result.text).toMatch(/Query not allowed/);
  expect(fake.calls()).toEqual([]);
  await mcp.close();
});
