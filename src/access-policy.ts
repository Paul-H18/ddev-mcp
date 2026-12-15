/**
 * Access levels of the server. They build on each other:
 * read < write < destructive.
 */
export type AccessLevel = "read" | "write" | "destructive";

export const ACCESS_LEVELS: readonly AccessLevel[] = ["read", "write", "destructive"];

const RANK: Record<AccessLevel, number> = { read: 0, write: 1, destructive: 2 };

const FLAG: Record<AccessLevel, string> = {
  read: "",
  write: "--allow-write",
  destructive: "--allow-destructive",
};

export class AccessDeniedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AccessDeniedError";
  }
}

/** True if the active level permits an action that needs `required`. */
export function allows(active: AccessLevel, required: AccessLevel): boolean {
  return RANK[active] >= RANK[required];
}

/** `--allow-destructive` includes write access. */
export function accessLevelFromFlags(flags: { allowWrite?: boolean; allowDestructive?: boolean }): AccessLevel {
  if (flags.allowDestructive) return "destructive";
  if (flags.allowWrite) return "write";
  return "read";
}

export function assertAccess(active: AccessLevel, required: AccessLevel, action: string): void {
  if (!allows(active, required)) {
    throw new AccessDeniedError(
      `Access denied: ${action} needs ${required} access. Start the server with ${FLAG[required]} to allow it.`
    );
  }
}

/** Composer subcommands that only read. Abbreviations are deliberately not listed. */
const COMPOSER_READ_COMMANDS = new Set([
  "about",
  "audit",
  "check-platform-reqs",
  "depends",
  "diagnose",
  "fund",
  "help",
  "info",
  "licenses",
  "list",
  "outdated",
  "prohibits",
  "search",
  "show",
  "status",
  "suggests",
  "validate",
  "why",
  "why-not",
]);

const COMPOSER_READ_ONLY_FLAGS = new Set(["--version", "-V", "--help", "-h"]);

/**
 * Access level a Composer call needs. Anything not known to be read-only is a
 * write, including abbreviations and global options placed before the
 * subcommand (whose values cannot be told apart from a subcommand).
 */
export function composerAccess(args: string[]): AccessLevel {
  const first = args[0];
  if (first === undefined) return "write";
  if (first.startsWith("-")) {
    return args.every((arg) => COMPOSER_READ_ONLY_FLAGS.has(arg)) ? "read" : "write";
  }
  return COMPOSER_READ_COMMANDS.has(first) ? "read" : "write";
}

/** Artisan commands that delete or reset data. */
const ARTISAN_DESTRUCTIVE = new Set([
  "db:wipe",
  "horizon:clear",
  "model:prune",
  "queue:prune-batches",
  "queue:prune-failed",
  "telescope:clear",
  "telescope:prune",
  "migrate:fresh",
  "migrate:refresh",
  "migrate:reset",
  "migrate:rollback",
  "queue:clear",
  "queue:flush",
]);

/** Artisan commands the generic tool refuses, with the reason. */
const ARTISAN_BLOCKED: Record<string, string> = {
  tinker: "use ddev_laravel_tinker",
  serve: "it runs until stopped",
  "queue:work": "it runs until stopped",
  "queue:listen": "it runs until stopped",
  "schedule:work": "it runs until stopped",
  horizon: "it runs until stopped",
  "reverb:start": "it runs until stopped",
  "octane:start": "it runs until stopped",
  pail: "it runs until stopped; use ddev_laravel_log",
  db: "it opens an interactive database shell; use ddev_db_query",
  "horizon:work": "it runs until stopped",
  "pulse:work": "it runs until stopped",
  "pulse:check": "it runs until stopped",
  "inertia:start-ssr": "it runs until stopped",
  "nightwatch:agent": "it runs until stopped",
};

/**
 * Access level an artisan call needs: commands that delete or reset data
 * are destructive, everything else is a write (the generic artisan tool
 * runs project code).
 */
export function artisanAccess(args: string[]): AccessLevel {
  const command = args[0] ?? "";
  if (ARTISAN_DESTRUCTIVE.has(command) && !args.includes("--pretend")) return "destructive";
  if (command === "schema:dump" && args.includes("--prune")) return "destructive";
  return "write";
}

/** Throws for artisan commands the generic tool must not run. */
export function assertArtisanAllowed(args: string[]): void {
  const reason = ARTISAN_BLOCKED[args[0] ?? ""];
  if (reason) {
    throw new AccessDeniedError(`artisan ${args[0]} is not available here: ${reason}.`);
  }
}
