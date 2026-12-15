import { getProjectStatus } from "./project-service.js";
import { runInProject, type ProjectTarget } from "./ddev-command.js";
import { assertDatabaseName, assertTableName } from "./validation.js";
import { allows, assertAccess, type AccessLevel } from "./access-policy.js";
import { sqlAccess, validateQuerySecurity } from "./sql-security.js";

export { isReadOnlyQuery, validateQuerySecurity } from "./sql-security.js";

export type DatabaseType = "postgres" | "mysql" | "mariadb";

export async function getDatabaseType(target: ProjectTarget = {}): Promise<DatabaseType> {
  const project = await getProjectStatus(target);
  const type = project?.database?.type?.toLowerCase();
  return type === "postgres" || type === "mariadb" ? type : "mysql";
}

const MODE_LABEL: Record<AccessLevel, string> = {
  read: "🔒 Read-Only Mode",
  write: "🔓 Write Mode",
  destructive: "⚠️ Destructive Mode",
};

/**
 * Build the `ddev exec` argv for a query. In read mode the session is
 * read-only, so the database rejects writes the regex check misses.
 */
export function buildQueryArgs(dbType: DatabaseType, query: string, readOnly: boolean, database?: string): string[] {
  // `--raw` keeps every argument separate inside the container (no bash -c),
  // and execFile keeps them separate on the host. The query is one argument.
  const args = ["exec", "--raw", "--"];
  if (dbType === "postgres") {
    if (readOnly) args.push("env", "PGOPTIONS=-c default_transaction_read_only=on");
    args.push("psql", "-v", "ON_ERROR_STOP=1");
    if (database) args.push("-d", database);
    args.push("-c", query);
  } else {
    args.push("mysql");
    if (readOnly) args.push("--init-command=SET SESSION TRANSACTION READ ONLY");
    if (database) args.push("-D", database);
    args.push("-e", query);
  }
  return args;
}

export async function dbQuery(
  query: string,
  accessLevel: AccessLevel,
  target: ProjectTarget = {},
  database?: string
): Promise<string> {
  // Order matters for the error message: permanently blocked patterns first,
  // then DROP TABLE / TRUNCATE, then the read-only check.
  const blocked = validateQuerySecurity(query, true);
  if (!blocked.allowed) {
    throw new Error(`Query not allowed: ${blocked.reason}`);
  }
  if (sqlAccess(query) === "destructive") {
    assertAccess(accessLevel, "destructive", "DROP TABLE / TRUNCATE");
  }
  const security = validateQuerySecurity(query, allows(accessLevel, "write"));
  if (!security.allowed) {
    throw new Error(`Query not allowed: ${security.reason}`);
  }
  if (database) assertDatabaseName(database);

  const dbType = await getDatabaseType(target);
  const args = buildQueryArgs(dbType, query, accessLevel === "read", database);
  // Hooks run for writes (like a manual call) but not for reads.
  const output = await runInProject(target, args, { timeoutMs: 60_000, skipHooks: sqlAccess(query) === "read" });
  return `Query executed successfully (${dbType}) [${MODE_LABEL[accessLevel]}]:\n\n${output}`;
}

/**
 * Run a fixed introspection statement. Always in a read-only session and
 * without hooks, whatever the server's access level.
 */
async function introspect(
  target: ProjectTarget,
  build: (dbType: DatabaseType) => string,
  database?: string
): Promise<{ dbType: DatabaseType; output: string }> {
  if (database) assertDatabaseName(database);
  const dbType = await getDatabaseType(target);
  const args = buildQueryArgs(dbType, build(dbType), true, database);
  const output = await runInProject(target, args, { timeoutMs: 60_000, skipHooks: true });
  return { dbType, output };
}

/** Quote a validated (schema.)table name as an identifier. */
function quoteTable(dbType: DatabaseType, table: string): string {
  const quote = dbType === "postgres" ? '"' : "`";
  return assertTableName(table)
    .split(".")
    .map((part) => `${quote}${part}${quote}`)
    .join(".");
}

export function listTables(target: ProjectTarget, database?: string) {
  return introspect(target, (dbType) => (dbType === "postgres" ? "\\dt" : "SHOW TABLES"), database);
}

export function describeTable(target: ProjectTarget, table: string, database?: string) {
  // Validate before any ddev call.
  assertTableName(table);
  return introspect(
    target,
    (dbType) => (dbType === "postgres" ? `\\d ${quoteTable(dbType, table)}` : `DESCRIBE ${quoteTable(dbType, table)}`),
    database
  );
}

export function listDatabases(target: ProjectTarget) {
  return introspect(target, (dbType) => (dbType === "postgres" ? "\\l" : "SHOW DATABASES"));
}
