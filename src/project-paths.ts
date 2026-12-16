import { realpathSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { InputError } from "./validation.js";

/** Where the project is mounted in the DDEV web container. */
export const CONTAINER_ROOT = "/var/www/html";

function isInside(root: string, path: string): boolean {
  const rel = relative(root, path);
  return rel === "" || (!rel.startsWith(`..${sep}`) && rel !== ".." && !isAbsolute(rel));
}

/**
 * Resolve a path given relative to the project root to its real path and make
 * sure it stays inside the project (no `..`, no absolute path, no symlink out).
 * The file must exist.
 */
export function resolveInsideProject(root: string, relativePath: string): string {
  if (isAbsolute(relativePath)) {
    throw new InputError(`Path '${relativePath}' must be relative to the project root`);
  }
  const realRoot = realpathSync(root);
  let real: string;
  try {
    real = realpathSync(resolve(realRoot, relativePath));
  } catch {
    throw new InputError(`File '${relativePath}' not found in the project`);
  }
  if (!isInside(realRoot, real)) {
    throw new InputError(`Path '${relativePath}' is outside the project`);
  }
  return real;
}
