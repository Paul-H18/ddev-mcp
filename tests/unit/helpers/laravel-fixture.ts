import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** Turn `dir` into a minimal DDEV project with a Laravel app (files only). */
export function makeLaravelApp(dir: string, options: { packages?: string[]; ddevConfig?: string } = {}): string {
  mkdirSync(join(dir, ".ddev"), { recursive: true });
  writeFileSync(join(dir, ".ddev", "config.yaml"), options.ddevConfig ?? "name: demo\ntype: laravel\n");
  writeFileSync(join(dir, "artisan"), "#!/usr/bin/env php\n<?php\n");
  const dev = Object.fromEntries((options.packages ?? []).map((p) => [p, "*"]));
  writeFileSync(
    join(dir, "composer.json"),
    JSON.stringify({ require: { php: "^8.3", "laravel/framework": "^13.0" }, "require-dev": dev })
  );
  return dir;
}

/** A DDEV project without Laravel. */
export function makePlainProject(dir: string): string {
  mkdirSync(join(dir, ".ddev"), { recursive: true });
  writeFileSync(join(dir, ".ddev", "config.yaml"), "name: plain\ntype: php\n");
  return dir;
}
