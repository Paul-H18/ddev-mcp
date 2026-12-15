export class InputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InputError";
  }
}

const PROJECT_NAME = /^[A-Za-z0-9][A-Za-z0-9-]{0,63}$/;
const DATABASE_NAME = /^[A-Za-z0-9_][A-Za-z0-9_$-]{0,63}$/;

export function assertProjectName(name: string): string {
  if (!PROJECT_NAME.test(name)) {
    throw new InputError(
      `Invalid project name '${name}': only letters, digits and hyphens are allowed (max. 64 characters).`
    );
  }
  return name;
}

export function assertDatabaseName(name: string): string {
  if (!DATABASE_NAME.test(name)) {
    throw new InputError(
      `Invalid database name '${name}': only letters, digits, '_', '$' and '-' are allowed (max. 64 characters).`
    );
  }
  return name;
}

function assertPattern(kind: string, value: string, pattern: RegExp, rule: string): string {
  if (!pattern.test(value)) {
    throw new InputError(`Invalid ${kind} '${value}': ${rule}`);
  }
  return value;
}

/** DDEV service name, e.g. web, db, redis. */
export function assertServiceName(name: string): string {
  return assertPattern(
    "service name",
    name,
    /^[a-z0-9][a-z0-9_-]{0,63}$/,
    "only lowercase letters, digits, '_' and '-' are allowed."
  );
}

/** Container user for `ddev exec -u`. */
export function assertUserName(name: string): string {
  return assertPattern("user name", name, /^[a-z_][a-z0-9_-]{0,31}$/, "only lowercase letters, digits, '_' and '-'.");
}

export function assertSnapshotName(name: string): string {
  return assertPattern(
    "snapshot name",
    name,
    /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/,
    "only letters, digits, '.', '_' and '-' are allowed (max. 100 characters)."
  );
}

/** Table name, optionally schema-qualified (schema.table). */
export function assertTableName(name: string): string {
  return assertPattern(
    "table name",
    name,
    /^[A-Za-z_][A-Za-z0-9_$]{0,63}(\.[A-Za-z_][A-Za-z0-9_$]{0,63})?$/,
    "only letters, digits, '_' and '$', optionally as schema.table."
  );
}

export const EXPORT_EXTENSIONS = [".sql", ".sql.gz", ".sql.zst", ".sql.xz", ".sql.bz2"];

/** A bare file name (no path) with a SQL dump extension. */
export function assertExportFileName(name: string): string {
  assertPattern(
    "file name",
    name,
    /^[A-Za-z0-9][A-Za-z0-9._-]{0,150}$/,
    "only a file name without path (letters, digits, '.', '_', '-')."
  );
  if (!EXPORT_EXTENSIONS.some((ext) => name.endsWith(ext))) {
    throw new InputError(`Invalid file name '${name}': use one of ${EXPORT_EXTENSIONS.join(", ")}.`);
  }
  return name;
}

/** Mailpit message ID. */
export function assertMessageId(id: string): string {
  return assertPattern("message ID", id, /^[A-Za-z0-9-]{1,64}$/, "only letters, digits and '-'.");
}

/**
 * Split a command line into arguments without invoking a shell.
 * Supports single quotes (literal), double quotes (with \" and \\ escapes)
 * and backslash escapes outside quotes. No variable, glob or command expansion.
 */
export function splitArgs(input: string): string[] {
  const args: string[] = [];
  let current = "";
  let hasToken = false;
  let quote: "'" | '"' | null = null;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];

    if (quote === "'") {
      if (ch === "'") quote = null;
      else current += ch;
      continue;
    }

    if (quote === '"') {
      if (ch === '"') {
        quote = null;
      } else if (ch === "\\" && (input[i + 1] === '"' || input[i + 1] === "\\")) {
        current += input[++i];
      } else {
        current += ch;
      }
      continue;
    }

    if (ch === "'" || ch === '"') {
      quote = ch;
      hasToken = true;
    } else if (ch === "\\" && i + 1 < input.length) {
      current += input[++i];
      hasToken = true;
    } else if (/\s/.test(ch)) {
      if (hasToken) {
        args.push(current);
        current = "";
        hasToken = false;
      }
    } else {
      current += ch;
      hasToken = true;
    }
  }

  if (quote) {
    throw new InputError(`Unterminated ${quote} quote in: ${input}`);
  }
  if (hasToken) args.push(current);
  return args;
}
