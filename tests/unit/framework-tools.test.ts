import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { installFakeDdev, type FakeDdev } from "./helpers/fake-ddev.js";
import { connect } from "./helpers/client.js";
import { makeLaravelApp, makePlainProject } from "./helpers/laravel-fixture.js";
import { makeNodeApp } from "./helpers/node-fixture.js";
import { LARAVEL_READ_TOOLS, LARAVEL_WRITE_TOOLS, NODE_READ_TOOLS, NODE_WRITE_TOOLS, READ_TOOLS } from "./helpers/tool-lists.js";

let fake: FakeDdev;
let base: string;
let laravel: string;
let horizonApp: string;
let plain: string;
const uri = (path: string) => pathToFileURL(path).href;

beforeAll(() => {
  fake = installFakeDdev();
  base = realpathSync(mkdtempSync(join(tmpdir(), "ddev-mcp-fw-")));
  laravel = makeLaravelApp(join(base, "laravel"));
  horizonApp = makeLaravelApp(join(base, "horizon"), { packages: ["laravel/horizon"] });
  plain = makePlainProject(join(base, "plain"));
});

afterAll(() => {
  fake.cleanup();
  rmSync(base, { recursive: true, force: true });
});

beforeEach(() => {
  fake.reset();
  process.env.FAKE_DDEV_ROOT = fake.dir;
});

type Mcp = Awaited<ReturnType<typeof connect>>;
const names = async (mcp: Mcp) => (await mcp.client.listTools()).tools.map((t) => t.name).sort();
const laravelNames = async (mcp: Mcp) => (await names(mcp)).filter((n) => n.startsWith("ddev_laravel_"));

test("outside a Laravel project no Laravel tools are offered", async () => {
  // Server cwd (the repo) is no DDEV project; every project from `ddev list` lives in fake.dir, which is no Laravel app.
  const mcp = await connect({ allowDestructiveOperations: true });
  expect(await laravelNames(mcp)).toEqual([]);
  await mcp.close();
});

test("the single project decides", async () => {
  process.env.FAKE_DDEV_ROOT = laravel;
  const read = await connect({ defaultProjectName: "demo" });
  expect(await laravelNames(read)).toEqual(LARAVEL_READ_TOOLS);
  await read.close();

  const write = await connect({ defaultProjectName: "demo", allowWriteOperations: true });
  expect(await laravelNames(write)).toEqual([...LARAVEL_READ_TOOLS, ...LARAVEL_WRITE_TOOLS].sort());
  await write.close();

  process.env.FAKE_DDEV_ROOT = plain;
  const other = await connect({ defaultProjectName: "demo", allowWriteOperations: true });
  expect(await laravelNames(other)).toEqual([]);
  await other.close();
});

test("read mode has no tinker", async () => {
  const mcp = await connect({}, { roots: [uri(laravel)] });
  const list = await names(mcp);
  expect(list).not.toContain("ddev_laravel_tinker");
  expect(list).toEqual([...READ_TOOLS, ...LARAVEL_READ_TOOLS].sort());
  await mcp.close();
});

test("the tool list follows the client's roots", async () => {
  const mcp = await connect({ allowWriteOperations: true }, { roots: [uri(plain)] });
  expect(await laravelNames(mcp)).toEqual([]);

  let changes = 0;
  mcp.client.setNotificationHandler("notifications/tools/list_changed", () => {
    changes++;
  });
  await mcp.setRoots([uri(join(laravel, "app"))]);
  await new Promise((resolve) => setTimeout(resolve, 20));
  await mcp.server.frameworkSettled();
  expect(await laravelNames(mcp)).toContain("ddev_laravel_tinker");
  expect(changes).toBeGreaterThan(0);

  await mcp.setRoots([uri(plain)]);
  await new Promise((resolve) => setTimeout(resolve, 20));
  await mcp.server.frameworkSettled();
  expect(await laravelNames(mcp)).toEqual([]);
  await mcp.close();
});

test("without a workspace project, any Laravel project in ddev list enables the tools", async () => {
  process.env.FAKE_DDEV_ROOT = laravel;
  const mcp = await connect();
  expect(await laravelNames(mcp)).toEqual(LARAVEL_READ_TOOLS);
  await mcp.close();
});

test("Horizon and Telescope tools need their package", async () => {
  const mcp = await connect({}, { roots: [uri(horizonApp)] });
  const list = await laravelNames(mcp);
  expect(list).toContain("ddev_laravel_horizon");
  expect(list).not.toContain("ddev_laravel_telescope");
  await mcp.close();
});

test("allowed-commands still limits the Laravel tools", async () => {
  const mcp = await connect({ allowedCommands: ["ddev_laravel_routes"] }, { roots: [uri(laravel)] });
  expect(await names(mcp)).toEqual(["ddev_laravel_routes"]);
  await mcp.close();
});

test("a call checks the target project, not just the workspace", async () => {
  const mcp = await connect({}, { roots: [uri(laravel)] });
  process.env.FAKE_DDEV_ROOT = plain;
  const result = await mcp.call("ddev_laravel_routes", { project_name: "other" });
  expect(result.isError).toBe(true);
  expect(result.text).toMatch(/'other' is not a Laravel project/);
  expect(fake.calls().map((c) => c.args[0])).toEqual(["describe"]);

  process.env.FAKE_DDEV_ROOT = horizonApp;
  const horizon = await mcp.call("ddev_laravel_routes", { project_name: "other" });
  expect(horizon.isError).toBe(false);
  await mcp.close();
});

describe("review fixes", () => {
  let errorSpy: jest.SpyInstance;
  beforeEach(() => {
    errorSpy = jest.spyOn(console, "error").mockImplementation(() => undefined);
  });
  afterEach(() => errorSpy.mockRestore());

  test("if DDEV cannot be reached, the server starts without Laravel tools and logs it", async () => {
    process.env.FAKE_DDEV_DOWN = "1";
    process.env.FAKE_DDEV_ROOT = laravel;
    const mcp = await connect({ defaultProjectName: "demo" });
    expect(await laravelNames(mcp)).toEqual([]);
    expect(errorSpy).toHaveBeenCalledWith(expect.stringMatching(/Could not check the workspace for frameworks/));
    await mcp.close();
  });

  test("several roots: tools and packages from any Laravel root", async () => {
    const mcp = await connect({}, { roots: [uri(plain), uri(laravel), uri(horizonApp)] });
    expect(await laravelNames(mcp)).toContain("ddev_laravel_horizon");
    await mcp.close();
  });

  test("a package tool checks the package in the target project", async () => {
    const mcp = await connect({}, { roots: [uri(horizonApp)] });
    process.env.FAKE_DDEV_ROOT = laravel;
    const result = await mcp.call("ddev_laravel_horizon", { project_name: "other" });
    expect(result.isError).toBe(true);
    expect(result.text).toMatch(/does not have laravel\/horizon installed/);
    await mcp.close();
  });

  test("a write call re-checks the workspace, e.g. after composer require", async () => {
    const app = makeLaravelApp(join(base, "grows"));
    const mcp = await connect({ allowWriteOperations: true }, { roots: [uri(app)] });
    expect(await laravelNames(mcp)).not.toContain("ddev_laravel_horizon");
    makeLaravelApp(app, { packages: ["laravel/horizon"] });
    await mcp.call("ddev_composer_command", { command: "require laravel/horizon" });
    await mcp.server.frameworkSettled();
    expect(await laravelNames(mcp)).toContain("ddev_laravel_horizon");
    await mcp.close();
  });
});

describe("Node tools", () => {
  const nodeNames = async (mcp: Mcp) => (await names(mcp)).filter((n) => n.startsWith("ddev_node_"));

  test("a Node project gets them, without the Laravel tools; a plain one gets neither", async () => {
    const app = makeNodeApp(makePlainProject(join(base, "next")));
    const read = await connect({}, { roots: [uri(app)] });
    expect(await names(read)).toEqual([...READ_TOOLS, ...NODE_READ_TOOLS].sort());
    await read.close();
    const write = await connect({ allowWriteOperations: true }, { roots: [uri(app)] });
    expect(await nodeNames(write)).toEqual([...NODE_READ_TOOLS, ...NODE_WRITE_TOOLS].sort());
    await write.close();
    const none = await connect({ allowWriteOperations: true }, { roots: [uri(plain)] });
    expect(await nodeNames(none)).toEqual([]);
    await none.close();
  });

  test("a Laravel app with Vite gets both, one with a frontend folder too", async () => {
    const vite = makeNodeApp(makeLaravelApp(join(base, "laravel-vite")), { framework: "vite", scripts: { dev: "vite" } });
    const split = makeLaravelApp(join(base, "laravel-split"));
    makeNodeApp(join(split, "frontend"));
    for (const root of [vite, split]) {
      const mcp = await connect({}, { roots: [uri(root)] });
      expect(await names(mcp)).toEqual([...READ_TOOLS, ...LARAVEL_READ_TOOLS, ...NODE_READ_TOOLS].sort());
      await mcp.close();
    }
  });

  test("a call checks the target project", async () => {
    const mcp = await connect({}, { roots: [uri(join(base, "next"))] });
    process.env.FAKE_DDEV_ROOT = plain;
    const result = await mcp.call("ddev_node_info", { project_name: "other" });
    expect(result.isError).toBe(true);
    expect(result.text).toMatch(/'other' has no Node frontend/);
    await mcp.close();
  });

  test("a write call re-checks the workspace, e.g. after a scaffold", async () => {
    const root = makePlainProject(join(base, "scaffold"));
    const mcp = await connect({ allowWriteOperations: true }, { roots: [uri(root)] });
    expect(await nodeNames(mcp)).toEqual([]);
    makeNodeApp(root, { framework: "nuxt" });
    await mcp.call("ddev_exec_command", { command: "npx nuxi init ." });
    await mcp.server.frameworkSettled();
    expect(await nodeNames(mcp)).toContain("ddev_node_info");
    await mcp.close();
  });
});
