import { mkdtempSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { detectNodeApps, devServerKind, findBin, installedVersion, pathsInApp, scriptCommand, selectNodeApp } from "../../src/node-service.js";
import { makeDdevProject, makeNodeApp, writeFiles } from "./helpers/node-fixture.js";

let base: string;
let n = 0;
const fresh = () => makeDdevProject(join(base, `p${n++}`));

beforeAll(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), "ddev-mcp-node-")));
});
afterAll(() => rmSync(base, { recursive: true, force: true }));

describe("framework", () => {
  test.each([
    [{ next: "16", react: "19" }, "next"],
    [{ nuxt: "4", vue: "3", vite: "8" }, "nuxt"],
    [{ react: "19", vite: "8" }, "react"],
    [{ vite: "8", "laravel-vite-plugin": "3" }, "vite"],
  ])("%j is %s", (dependencies, framework) => {
    const dir = writeFiles(fresh(), { "package.json": JSON.stringify({ devDependencies: dependencies }) });
    expect(detectNodeApps(dir)).toMatchObject([{ framework, dir: ".", containerDir: "/var/www/html" }]);
  });

  test.each([
    ["no package.json", {}],
    ["none of the frameworks", { "package.json": '{"dependencies":{"express":"5"}}' }],
    ["broken JSON", { "package.json": "{ nope" }],
    ["a package.json that is a list", { "package.json": "[]" }],
    ["dependencies of the wrong type", { "package.json": '{"dependencies":["next"],"scripts":null}' }],
  ])("%s is no Node app", (_name, files) => {
    expect(detectNodeApps(writeFiles(fresh(), files as Record<string, string>))).toEqual([]);
  });

  test("a missing folder does not throw", () => {
    expect(detectNodeApps(join(base, "missing"))).toEqual([]);
  });
});

describe("package manager", () => {
  test.each([
    ["package-lock.json", "npm"],
    ["pnpm-lock.yaml", "pnpm"],
    ["yarn.lock", "yarn"],
    ["bun.lock", "bun"],
    ["bun.lockb", "bun"],
  ])("%s means %s", (lockfile, packageManager) => {
    const [app] = detectNodeApps(makeNodeApp(fresh(), { files: { [lockfile]: "" } }));
    expect(app).toMatchObject({ packageManager, packageManagerSource: lockfile });
  });

  test("the packageManager field wins over a lockfile", () => {
    const [app] = detectNodeApps(makeNodeApp(fresh(), { packageManager: "pnpm@10.28.0", files: { "package-lock.json": "" } }));
    expect(app).toMatchObject({ packageManager: "pnpm", packageManagerSource: "packageManager: pnpm@10.28.0" });
  });

  test("npm without any hint", () => {
    expect(detectNodeApps(makeNodeApp(fresh()))[0].packageManager).toBe("npm");
  });

  test("an app in a monorepo uses the lockfile of the project root, not one above it", () => {
    const dir = writeFiles(fresh(), { "pnpm-lock.yaml": "", "package.json": '{"private":true}' });
    makeNodeApp(join(dir, "apps", "web"));
    expect(detectNodeApps(dir)).toMatchObject([{ dir: "apps/web", packageManager: "pnpm" }]);

    writeFiles(base, { "yarn.lock": "" });
    expect(detectNodeApps(makeNodeApp(fresh()))[0].packageManager).toBe("npm");
    rmSync(join(base, "yarn.lock"));
  });
});

describe("folders", () => {
  test("finds apps two levels down, but not deeper, hidden, installed or symlinked ones", () => {
    const dir = fresh();
    for (const path of ["frontend", "apps/web", "a/b/c", ".hidden", "node_modules/next", "vendor/x"]) makeNodeApp(join(dir, path));
    symlinkSync(join(dir, "frontend"), join(dir, "link"));
    expect(detectNodeApps(dir).map((app) => app.dir)).toEqual(["apps/web", "frontend"]);
    expect(detectNodeApps(dir)[1].containerDir).toBe("/var/www/html/frontend");
  });

  test("selection: root first, then the only app, otherwise app_dir", () => {
    const root = makeNodeApp(fresh(), { framework: "vite" });
    makeNodeApp(join(root, "frontend"));
    const withRoot = detectNodeApps(root);
    expect(selectNodeApp(withRoot).dir).toBe(".");
    expect(selectNodeApp(withRoot, "frontend").dir).toBe("frontend");
    expect(selectNodeApp(withRoot, "./frontend/").dir).toBe("frontend");

    const single = fresh();
    makeNodeApp(join(single, "frontend"));
    expect(selectNodeApp(detectNodeApps(single)).dir).toBe("frontend");

    const several = fresh();
    for (const path of ["one", "two", "deep/er/app"]) makeNodeApp(join(several, path));
    expect(() => selectNodeApp(detectNodeApps(several))).toThrow(/several Node apps \(one, two\).*app_dir/);
    // An explicit folder may be deeper than the search goes.
    expect(selectNodeApp(detectNodeApps(several), "deep/er/app").containerDir).toBe("/var/www/html/deep/er/app");
  });

  test("app_dir stays inside the project", () => {
    makeNodeApp(join(base, "outside"));
    const dir = makeNodeApp(fresh());
    symlinkSync(join(base, "outside"), join(dir, "out"));
    const apps = detectNodeApps(dir);
    expect(() => selectNodeApp(apps, "../outside")).toThrow(/outside the project/);
    expect(() => selectNodeApp(apps, "out")).toThrow(/outside the project/);
    expect(() => selectNodeApp(apps, join(base, "outside"))).toThrow(/relative/);
    expect(() => selectNodeApp(apps, ".ddev")).toThrow(/No Node app in '.ddev'/);
  });
});

test("binaries and versions are found in the app or above it in the project", () => {
  const dir = makeNodeApp(fresh(), { installed: { eslint: "9.1.0" } });
  makeNodeApp(join(dir, "apps", "web"), { installed: { typescript: "5.9.3" } });
  const app = selectNodeApp(detectNodeApps(dir), "apps/web");
  expect(findBin(app, "tsc")).toBe("/var/www/html/apps/web/node_modules/.bin/tsc");
  expect(findBin(app, "eslint")).toBe("/var/www/html/node_modules/.bin/eslint");
  expect(findBin(app, "nope")).toBeUndefined();
  expect(installedVersion(app, "typescript")).toBe("5.9.3");
  expect(installedVersion(app, "eslint")).toBe("9.1.0");
});

test("paths cannot become options", () => {
  const [app] = detectNodeApps(makeNodeApp(fresh(), { files: { "--fix": "", "src/a.ts": "" } }));
  expect(pathsInApp(app, ["--fix", "src/a.ts", "."])).toEqual(["./--fix", "./src/a.ts", "."]);
  expect(() => pathsInApp(app, ["../x"])).toThrow();
});

describe("scripts", () => {
  test.each([
    ["npm", ["npm", "run", "dev", "--", "-p", "1"]],
    ["pnpm", ["pnpm", "run", "dev", "-p", "1"]],
    ["yarn", ["yarn", "run", "dev", "-p", "1"]],
    ["bun", ["bun", "run", "dev", "-p", "1"]],
  ])("arguments with %s", (manager, expected) => {
    const [app] = detectNodeApps(makeNodeApp(fresh(), { packageManager: `${manager}@1.0.0` }));
    expect(scriptCommand(app, "dev", ["-p", "1"])).toEqual(expected);
  });

  test("unknown and inherited names are refused", () => {
    const [app] = detectNodeApps(makeNodeApp(fresh()));
    for (const name of ["nope", "toString", "--version"]) expect(() => scriptCommand(app, name)).toThrow(/No script/);
  });

  test.each([
    ["next dev", "next"],
    ["next dev --turbo -p 4000", "next"],
    ["NODE_OPTIONS=--inspect node_modules/.bin/next dev", "next"],
    ["nuxt dev --host", "nuxt"],
    ["nuxi dev", "nuxt"],
    ["vite", "vite"],
    ["vite --host 0.0.0.0", "vite"],
    ["vite dev", "vite"],
    ['concurrently "php artisan serve" "vite"', "vite"],
    ["./node_modules/.bin/vite --port 1", "vite"],
    ["next build", undefined],
    ["vite build", undefined],
    ["rm -rf node_modules/.vite", undefined],
    ["vite build && vite preview", undefined],
    ["vitest", undefined],
    ["eslint vite.config.ts", undefined],
    ["vite-node script.ts", undefined],
    ["next-sitemap dev", undefined],
  ])("%s → %s", (script, kind) => {
    expect(devServerKind(script)).toBe(kind);
  });
});
