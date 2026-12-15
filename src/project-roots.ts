import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** The nearest directory at or above `dir` that holds `.ddev/config.yaml`. */
export function findDdevRoot(dir: string): string | undefined {
  let current = resolve(dir);
  for (;;) {
    if (existsSync(join(current, ".ddev", "config.yaml"))) return current;
    const parent = dirname(current);
    if (parent === current) return undefined;
    current = parent;
  }
}

/** DDEV project roots for a list of MCP root URIs, without duplicates. */
export function ddevRootsFromUris(uris: string[]): string[] {
  const roots = new Set<string>();
  for (const uri of uris) {
    let path: string;
    try {
      path = fileURLToPath(uri);
    } catch {
      continue; // Not a file:// URI.
    }
    const root = findDdevRoot(path);
    if (root) roots.add(root);
  }
  return [...roots];
}
