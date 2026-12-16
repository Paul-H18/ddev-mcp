import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

/** Write files (path → content) below `dir`, creating folders. */
export function writeFiles(dir: string, files: Record<string, string>): string {
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), content);
  }
  return dir;
}

export interface NodeAppOptions {
  framework?: string;
  scripts?: Record<string, string>;
  packageManager?: string;
  /** Installed packages (name → version) with a file in node_modules/.bin. */
  installed?: Record<string, string>;
  dependencies?: Record<string, string>;
  files?: Record<string, string>;
}

/** Turn `dir` into a minimal Node app (files only). */
export function makeNodeApp(dir: string, options: NodeAppOptions = {}): string {
  const { framework = "next", scripts = { dev: "next dev", build: "next build" }, packageManager, installed = {}, dependencies = {}, files = {} } = options;
  const modules = Object.fromEntries(
    Object.entries(installed).flatMap(([name, version]) => [
      [`node_modules/${name}/package.json`, JSON.stringify({ name, version })],
      [`node_modules/.bin/${name === "typescript" ? "tsc" : name}`, ""],
    ])
  );
  return writeFiles(dir, {
    "package.json": JSON.stringify({ name: "app", packageManager, scripts, dependencies: { [framework]: "^1.0.0", ...dependencies } }),
    ...modules,
    ...files,
  });
}

/** A DDEV project folder; `config` is the content of .ddev/config.yaml. */
export function makeDdevProject(dir: string, config = "name: demo\ntype: generic\n"): string {
  return writeFiles(dir, { ".ddev/config.yaml": config });
}
