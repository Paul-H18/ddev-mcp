import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { detectLaravel } from "../../src/laravel-service.js";
import { makeLaravelApp, makePlainProject } from "./helpers/laravel-fixture.js";

let base: string;
let n = 0;
const fresh = () => {
  const dir = join(base, `p${n++}`);
  mkdirSync(dir);
  return dir;
};

beforeAll(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), "ddev-mcp-laravel-")));
});
afterAll(() => rmSync(base, { recursive: true, force: true }));

test("artisan plus laravel/framework is Laravel", () => {
  const dir = makeLaravelApp(fresh(), { packages: ["laravel/telescope"] });
  const info = detectLaravel(dir);
  expect(info).toMatchObject({ root: dir, projectRoot: dir, containerDir: "/var/www/html" });
  expect(info?.packages.has("laravel/framework")).toBe(true);
  expect(info?.packages.has("laravel/telescope")).toBe(true);
});

test("a plain DDEV project is not Laravel", () => {
  expect(detectLaravel(makePlainProject(fresh()))).toBeNull();
});

test("artisan alone is not enough", () => {
  const dir = makePlainProject(fresh());
  writeFileSync(join(dir, "artisan"), "");
  writeFileSync(join(dir, "composer.json"), JSON.stringify({ require: { "symfony/console": "*" } }));
  expect(detectLaravel(dir)).toBeNull();
});

test("composer.json alone is not enough", () => {
  const dir = makeLaravelApp(fresh());
  rmSync(join(dir, "artisan"));
  expect(detectLaravel(dir)).toBeNull();
});

test("laravel/framework only in require-dev does not count", () => {
  const dir = makePlainProject(fresh());
  writeFileSync(join(dir, "artisan"), "");
  writeFileSync(join(dir, "composer.json"), JSON.stringify({ "require-dev": { "laravel/framework": "*" } }));
  expect(detectLaravel(dir)).toBeNull();
});

test("broken composer.json is not Laravel and does not throw", () => {
  const dir = makeLaravelApp(fresh());
  writeFileSync(join(dir, "composer.json"), "{ not json");
  expect(detectLaravel(dir)).toBeNull();
});

test("composer_root moves the app into a subfolder", () => {
  const dir = fresh();
  makePlainProject(dir);
  writeFileSync(join(dir, ".ddev", "config.yaml"), "name: x\ncomposer_root: backend # the app\n");
  makeLaravelApp(join(dir, "backend"));
  // makeLaravelApp also wrote backend/.ddev, which does not matter here.
  const info = detectLaravel(dir);
  expect(info).toMatchObject({ projectRoot: dir, root: join(dir, "backend"), containerDir: "/var/www/html/backend" });
});

test("composer_root outside the project is ignored", () => {
  const dir = fresh();
  makeLaravelApp(join(base, "outside"));
  makePlainProject(dir);
  writeFileSync(join(dir, ".ddev", "config.yaml"), "composer_root: ../outside\n");
  expect(detectLaravel(dir)).toBeNull();

  symlinkSync(join(base, "outside"), join(dir, "link"));
  writeFileSync(join(dir, ".ddev", "config.yaml"), "composer_root: link\n");
  expect(detectLaravel(dir)).toBeNull();
});

test("a missing project folder is not Laravel", () => {
  expect(detectLaravel(join(base, "nope"))).toBeNull();
});

test("composer_root from a config.*.yaml override wins", () => {
  const dir = fresh();
  makePlainProject(dir);
  writeFileSync(join(dir, ".ddev", "config.local.yaml"), "composer_root: api\n");
  makeLaravelApp(join(dir, "api"));
  expect(detectLaravel(dir)?.containerDir).toBe("/var/www/html/api");
});
