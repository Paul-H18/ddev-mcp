import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveInsideProject } from "../../src/project-paths.js";
import { assertExportFileName } from "../../src/validation.js";

let base: string;
let root: string;

beforeAll(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), "ddev-mcp-paths-")));
  root = join(base, "project");
  mkdirSync(join(root, "dumps"), { recursive: true });
  writeFileSync(join(root, "dumps", "db.sql"), "");
  writeFileSync(join(base, "secret.sql"), "");
  symlinkSync(join(base, "secret.sql"), join(root, "dumps", "link-out.sql"));
  symlinkSync(join(root, "dumps", "db.sql"), join(root, "link-in.sql"));
});

afterAll(() => rmSync(base, { recursive: true, force: true }));

test("accepts files inside the project, including symlinks that stay inside", () => {
  expect(resolveInsideProject(root, "dumps/db.sql")).toBe(join(root, "dumps", "db.sql"));
  expect(resolveInsideProject(root, "./dumps/../dumps/db.sql")).toBe(join(root, "dumps", "db.sql"));
  expect(resolveInsideProject(root, "link-in.sql")).toBe(join(root, "dumps", "db.sql"));
});

test.each([
  ["../secret.sql", /outside the project/],
  ["dumps/../../secret.sql", /outside the project/],
  ["dumps/link-out.sql", /outside the project/],
  ["/etc/passwd", /must be relative/],
  ["missing.sql", /not found/],
])("rejects %s", (path, message) => {
  expect(() => resolveInsideProject(root, path)).toThrow(message);
});

test.each(["db.sql", "db.sql.gz", "x-1_2.sql.zst", "a.sql.xz", "a.sql.bz2"])("accepts export name %s", (name) => {
  expect(assertExportFileName(name)).toBe(name);
});

test.each(["../x.sql", "dir/x.sql", "x.txt", ".hidden.sql", "-x.sql", "x.sql.tar"])("rejects export name %s", (name) => {
  expect(() => assertExportFileName(name)).toThrow(/Invalid file name/);
});
