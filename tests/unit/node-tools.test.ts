import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { installFakeDdev, type FakeDdev } from "./helpers/fake-ddev.js";
import { connect } from "./helpers/client.js";
import { makeDdevProject, makeNodeApp, writeFiles } from "./helpers/node-fixture.js";

let fake: FakeDdev;
type Mcp = Awaited<ReturnType<typeof connect>>;
let read: Mcp;
let write: Mcp;

const P = { project_name: "demo" };
const SCRIPTS = { dev: "next dev", build: "next build", test: "vitest run", "gen:api": "node gen.mjs" };

const exec = (limit: number, ...command: string[]) => ["exec", "--raw", "-d", "/var/www/html", "--", "timeout", "-k", "10", String(limit), ...command];
/** ddev calls after project resolution (`describe`). */
const work = () => fake.calls().filter((c) => c.args[0] !== "describe");
const json = (text: string) => JSON.parse(text) as Record<string, unknown>;
const answer = (...answers: { match: string; stdout?: string; stderr?: string; exit?: number }[]) => {
  process.env.FAKE_DDEV_EXEC = JSON.stringify(answers);
};
const payloads = (marker: string) => [`$(touch ${marker})`, `\`touch ${marker}\``, `"; touch ${marker}; "`, `x && touch ${marker}`];

/** Reset the project (fake.dir) to a Next app. */
function app(options: Parameters<typeof makeNodeApp>[1] = {}) {
  for (const entry of ["package.json", "node_modules", "tsconfig.json", ".nuxt", "pnpm-lock.yaml", "app", "src"]) rmSync(join(fake.dir, entry), { recursive: true, force: true });
  makeNodeApp(fake.dir, { scripts: SCRIPTS, ...options });
}

beforeAll(async () => {
  fake = installFakeDdev();
  makeDdevProject(fake.dir);
  app();
  read = await connect();
  write = await connect({ allowWriteOperations: true });
});
afterAll(async () => {
  await read.close();
  await write.close();
  fake.cleanup();
});
beforeEach(() => {
  fake.reset();
  app();
});
afterEach(() => expect(existsSync(fake.marker)).toBe(false));

describe("tools that only read files", () => {
  test("info: framework, installed version, package manager and router", async () => {
    app({ packageManager: "pnpm@10.0.0", installed: { next: "16.5.2", typescript: "5.9.3" }, dependencies: { react: "^19", typescript: "^5" }, files: { "app/page.tsx": "", "tsconfig.json": "{}" } });
    const result = await read.call("ddev_node_info", P);
    expect(json(result.text)).toMatchObject({
      framework: "next",
      version: "16.5.2",
      package_manager: "pnpm",
      router: "app",
      typescript: true,
      packages: { next: "16.5.2", react: "^19 (not installed)", typescript: "5.9.3" },
    });
    expect(work()).toEqual([]);
  });

  test("info lists several apps if none is in the project root", async () => {
    rmSync(join(fake.dir, "package.json"));
    makeNodeApp(join(fake.dir, "one"));
    makeNodeApp(join(fake.dir, "two"), { framework: "nuxt" });
    expect(json((await read.call("ddev_node_info", P)).text)).toMatchObject({ apps: [{ dir: "one", framework: "next" }, { dir: "two", framework: "nuxt" }] });
    expect(json((await read.call("ddev_node_info", { ...P, app_dir: "two" })).text)).toMatchObject({ framework: "nuxt", other_apps: [{ dir: "one" }] });
    const scripts = await read.call("ddev_node_scripts", P);
    expect(scripts.isError).toBe(true);
    expect(scripts.text).toMatch(/app_dir/);
    rmSync(join(fake.dir, "one"), { recursive: true });
    rmSync(join(fake.dir, "two"), { recursive: true });
  });

  test("scripts and routes work while the project is stopped", async () => {
    process.env.FAKE_DDEV_STATUS = "stopped";
    writeFiles(fake.dir, { "app/page.tsx": "", "app/api/x/route.ts": "export function GET() {}" });
    expect(json((await read.call("ddev_node_scripts", P)).text)).toMatchObject({ scripts: SCRIPTS });
    expect(json((await read.call("ddev_node_routes", { ...P, kind: "api" })).text)).toMatchObject({ count: 1, routes: [{ path: "/api/x" }] });
    expect(json((await read.call("ddev_node_routes", { ...P, path: "nothing" })).text)).toEqual({ count: 0, routes: [] });
  });

  test("routes need Next or Nuxt", async () => {
    app({ framework: "vite" });
    const result = await read.call("ddev_node_routes", P);
    expect(result.isError).toBe(true);
    expect(result.text).toMatch(/this app uses vite/);
  });
});

test.each([
  ["ddev_node_lint", {}],
  ["ddev_node_typecheck", {}],
  ["ddev_node_outdated", {}],
  ["ddev_node_dev_server", {}],
  ["ddev_node_dev_log", {}],
  ["ddev_node_build", {}],
  ["ddev_node_install", {}],
])("%s does not start a stopped project", async (name, args) => {
  app({ installed: { eslint: "9.0.0", typescript: "5.0.0" }, files: { "tsconfig.json": "{}" } });
  process.env.FAKE_DDEV_STATUS = "stopped";
  const result = await write.call(name, { ...P, ...args });
  expect(result.isError).toBe(true);
  expect(result.text).toMatch(/not running \(stopped\).*ddev_start_project/);
  expect(work()).toEqual([]);
});

describe("lint", () => {
  const REPORT = JSON.stringify([{ filePath: "/var/www/html/src/a.ts", messages: [{ ruleId: "no-undef", severity: 2, message: "m", line: 1, column: 2 }] }]);

  test("findings are a result, although ESLint exits with 1; no --fix, no hooks", async () => {
    app({ installed: { eslint: "9.0.0" }, files: { "src/a.ts": "" } });
    answer({ match: "eslint", stdout: REPORT, exit: 1 });
    const result = await read.call("ddev_node_lint", { ...P, paths: ["src/a.ts"], errors_only: true });
    expect(result.isError).toBe(false);
    expect(json(result.text)).toMatchObject({ errors: 1, findings: [{ file: "src/a.ts", line: 1, rule: "no-undef" }] });
    expect(work()).toEqual([
      { args: exec(300, "/var/www/html/node_modules/.bin/eslint", "--format", "json", "--quiet", "--", "./src/a.ts"), cwd: fake.dir, skipHooks: true },
    ]);
  });

  test("before ESLint 9 the file types are named", async () => {
    app({ installed: { eslint: "8.57.0" } });
    answer({ match: "eslint", stdout: "[]" });
    expect(json((await read.call("ddev_node_lint", P)).text)).toMatchObject({ errors: 0, findings: [] });
    expect(work()[0].args).toContain("--ext");
  });

  test("a broken config is an error, without ddev's own failure line", async () => {
    app({ installed: { eslint: "9.0.0" } });
    answer({ match: "eslint", stderr: "Oops! Something went wrong!\n", exit: 2 });
    const result = await read.call("ddev_node_lint", P);
    expect(result).toMatchObject({ isError: true, text: "ESLint failed: Oops! Something went wrong!" });
  });

  test("missing ESLint and paths outside the app are refused before any call", async () => {
    expect((await read.call("ddev_node_lint", P)).text).toMatch(/ESLint is not installed/);
    app({ installed: { eslint: "9.0.0" } });
    expect((await read.call("ddev_node_lint", { ...P, paths: ["../.."] })).text).toMatch(/outside the project/);
    expect(work()).toEqual([]);
  });
});

describe("typecheck", () => {
  const ERROR = "broken.ts(1,14): error TS2322: Type 'string' is not assignable to type 'number'.\n";

  test("reports file and line and keeps the build info out of the project", async () => {
    app({ installed: { typescript: "5.9.3" }, files: { "tsconfig.json": '{ "include": ["**/*.ts"], }' } });
    answer({ match: "tsc", stdout: ERROR, exit: 2 });
    const result = await read.call("ddev_node_typecheck", P);
    expect(json(result.text)).toEqual({
      checked: ["tsconfig.json"],
      errors: 1,
      files: 1,
      findings: [{ file: "broken.ts", line: 1, column: 14, rule: "TS2322", severity: "error", message: "Type 'string' is not assignable to type 'number'." }],
    });
    const { args, skipHooks } = work()[0];
    expect(skipHooks).toBe(true);
    expect(args).toEqual(
      exec(300, "/var/www/html/node_modules/.bin/tsc", "--noEmit", "--pretty", "false", "--incremental", "--tsBuildInfoFile", expect.stringMatching(/^\/tmp\/ddev-mcp-[0-9a-f]{16}\.tsbuildinfo$/) as never, "-p", "tsconfig.json")
    );
  });

  test("a config that only has references: each is checked, shared errors count once", async () => {
    app({
      framework: "nuxt",
      installed: { "vue-tsc": "3.0.0" },
      files: {
        "tsconfig.json": '{ "files": [], "references": [{ "path": "./.nuxt/tsconfig.app.json" }, { "path": "./server" }] }',
        ".nuxt/tsconfig.app.json": "{}",
        "server/tsconfig.json": "{}",
      },
    });
    answer({ match: "vue-tsc", stdout: ERROR, exit: 2 });
    const result = await read.call("ddev_node_typecheck", P);
    expect(json(result.text)).toMatchObject({ checked: [".nuxt/tsconfig.app.json", "server/tsconfig.json"], errors: 1 });
    expect(work()).toHaveLength(2);
    rmSync(join(fake.dir, "server"), { recursive: true });
  });

  test("references are followed at any depth, cycles included; what is left out is named", async () => {
    const solution = (...paths: string[]) => JSON.stringify({ files: [], include: [], references: paths.map((path) => ({ path })) });
    const libs = Array.from({ length: 11 }, (_, i) => `./lib${i}.json`);
    const refs = Object.fromEntries(libs.map((path) => [`refs/pkg/${path.slice(2)}`, "{}"]));
    app({
      installed: { typescript: "5.9.3" },
      files: { "tsconfig.json": solution("./refs", "../../outside"), "refs/tsconfig.json": solution("./pkg", ".."), "refs/pkg/tsconfig.json": solution(...libs), ...refs },
    });
    answer({ match: "refs/pkg/lib3.json", stdout: ERROR, exit: 2 }, { match: "tsc" });
    const result = json((await read.call("ddev_node_typecheck", P)).text);
    expect(result).toMatchObject({ errors: 1, not_checked: ["../../outside/tsconfig.json", "refs/pkg/lib10.json"] });
    expect(result.checked).toHaveLength(10);
    rmSync(join(fake.dir, "refs"), { recursive: true });
  });

  test("Nuxt before 'nuxt prepare', and Vue without vue-tsc, get a hint", async () => {
    app({ framework: "nuxt", installed: { "vue-tsc": "3.0.0" }, files: { "tsconfig.json": '{"files":[],"references":[{"path":"./.nuxt/tsconfig.app.json"}]}' } });
    expect((await read.call("ddev_node_typecheck", P)).text).toMatch(/\.nuxt\/tsconfig\.app\.json does not exist.*nuxt prepare/);
    app({ framework: "nuxt", installed: { typescript: "5.0.0" }, files: { "tsconfig.json": "{}" } });
    expect((await read.call("ddev_node_typecheck", P)).text).toMatch(/vue-tsc is not installed/);
    expect(work()).toEqual([]);
  });

  test("a crash of the compiler is an error, not 'no errors'", async () => {
    app({ installed: { typescript: "5.9.3" }, files: { "tsconfig.json": "{}" } });
    answer({ match: "tsc", stderr: "Cannot find module 'x'", exit: 1 });
    const result = await read.call("ddev_node_typecheck", P);
    expect(result.isError).toBe(true);
    expect(result.text).toMatch(/Type check of tsconfig\.json failed: Cannot find module 'x'/);
  });
});

describe("outdated", () => {
  test("npm: exit 1 means outdated packages", async () => {
    answer({ match: "npm outdated", stdout: JSON.stringify({ next: { current: "1.0.0", wanted: "1.1.0", latest: "2.0.0" }, zod: { wanted: "4.0.0", latest: "4.0.0" } }), exit: 1 });
    const result = await read.call("ddev_node_outdated", P);
    expect(json(result.text)).toMatchObject({ count: 2, packages: [{ name: "next", current: "1.0.0", latest: "2.0.0" }, { name: "zod", current: "not installed" }] });
    expect(work()[0].args).toEqual(exec(120, "npm", "outdated", "--json"));
  });

  test("pnpm asks itself; nothing outdated is an empty list", async () => {
    app({ files: { "pnpm-lock.yaml": "" } });
    answer({ match: "pnpm outdated", stdout: "{}" });
    expect(json((await read.call("ddev_node_outdated", P)).text)).toEqual({ count: 0, packages: [] });
  });

  test("a registry error is an error", async () => {
    answer({ match: "npm outdated", stdout: '{"error":{"code":"ENOTFOUND"}}', stderr: "npm error network", exit: 1 });
    expect(await read.call("ddev_node_outdated", P)).toMatchObject({ isError: true, text: expect.stringMatching(/npm outdated failed/) as string });
  });
});

describe("write tools", () => {
  test.each([0, 1, 2, 3])("payload %i reaches the script as one literal argument", async (i) => {
    const payload = payloads(fake.marker)[i];
    const result = await write.call("ddev_node_run_script", { ...P, script: "test", args: [payload, "--watch=false"] });
    expect(result.isError).toBe(false);
    expect(work()).toEqual([{ args: exec(600, "npm", "run", "test", "--", payload, "--watch=false"), cwd: fake.dir, skipHooks: false }]);
  });

  test("run_script refuses dev servers and unknown scripts", async () => {
    expect((await write.call("ddev_node_run_script", { ...P, script: "dev" })).text).toMatch(/ddev_node_dev_server/);
    expect((await write.call("ddev_node_run_script", { ...P, script: "x; touch y" })).text).toMatch(/No script .*Scripts: dev, build, test, gen:api/);
    expect(work()).toEqual([]);
  });

  test("a failing script keeps stdout and stderr, a timeout says so", async () => {
    answer({ match: "run test", stdout: "1 test failed\n", stderr: "AssertionError\n", exit: 1 });
    const failed = await write.call("ddev_node_run_script", { ...P, script: "test" });
    expect(failed).toMatchObject({ isError: true, text: "npm run test failed (exit status 1):\n\n1 test failed\nAssertionError" });
    answer({ match: "run test", stdout: "still running\n", exit: 124 });
    const slow = await write.call("ddev_node_run_script", { ...P, script: "test", timeout_seconds: 5 });
    expect(slow.text).toMatch(/did not finish within 5 s and was stopped\.\n\nstill running$/);
    expect(work()[1].args.slice(5, 9)).toEqual(["timeout", "-k", "10", "5"]);
    answer({ match: "run test", exit: 137 });
    const killed = await write.call("ddev_node_run_script", { ...P, script: "test" });
    expect(killed.text).toMatch(/was killed after [\d.]+ s \(SIGKILL\).*out of memory/);
  });

  test("build succeeds or returns the end of the output", async () => {
    expect((await write.call("ddev_node_build", P)).text).toMatch(/^Build succeeded in [\d.]+ s/);
    expect(work()[0].args).toEqual(exec(900, "npm", "run", "build"));
    answer({ match: "run build", stdout: "Failed to type check.\n", exit: 1 });
    expect(await write.call("ddev_node_build", P)).toMatchObject({ isError: true, text: expect.stringMatching(/Build failed.*\n\nFailed to type check\.$/s) as string });
  });

  test.each([
    ["npm", ["npm", "install", "--no-fund"], ["npm", "ci", "--no-fund"], ["npm", "install", "--no-fund", "--save-dev"]],
    ["pnpm", ["pnpm", "install"], ["pnpm", "install", "--frozen-lockfile"], ["pnpm", "add", "--save-dev"]],
    ["yarn", ["yarn", "install"], ["yarn", "install", "--frozen-lockfile"], ["yarn", "add", "--dev"]],
    ["bun", ["bun", "install"], ["bun", "install", "--frozen-lockfile"], ["bun", "add", "--dev"]],
  ])("install and add with %s", async (manager, normal, frozen, add) => {
    app({ packageManager: `${manager}@1.0.0` });
    await write.call("ddev_node_install", P);
    await write.call("ddev_node_install", { ...P, frozen: true });
    await write.call("ddev_node_add", { ...P, packages: ["zod", "@nuxt/image@^1.2.0"], dev: true });
    expect(work().map((c) => c.args)).toEqual([exec(900, ...normal), exec(900, ...frozen), exec(600, ...add, "zod", "@nuxt/image@^1.2.0")]);
  });

  test.each(["--global", "-g", "../evil", "/etc", "git+https://x/y.git", "file:../x", "user/repo", "a b", "x@npm:y", "evil.tgz", "zod@evil.tgz", "zod@x.tar.gz", "$(id)", "", "@scope"])("add refuses %j", async (spec) => {
    const result = await write.call("ddev_node_add", { ...P, packages: ["zod", spec] });
    expect(result.isError).toBe(true);
    expect(work()).toEqual([]);
  });
});
