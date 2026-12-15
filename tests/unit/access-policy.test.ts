import { accessLevelFromFlags, allows, assertAccess, composerAccess } from "../../src/access-policy.js";
import { sqlAccess } from "../../src/sql-security.js";
import { buildQueryArgs } from "../../src/database-service.js";

describe("access levels", () => {
  test("levels build on each other", () => {
    expect(allows("read", "read")).toBe(true);
    expect(allows("read", "write")).toBe(false);
    expect(allows("write", "read")).toBe(true);
    expect(allows("write", "destructive")).toBe(false);
    expect(allows("destructive", "write")).toBe(true);
  });

  test("flags map to levels, --allow-destructive includes write", () => {
    expect(accessLevelFromFlags({})).toBe("read");
    expect(accessLevelFromFlags({ allowWrite: true })).toBe("write");
    expect(accessLevelFromFlags({ allowDestructive: true })).toBe("destructive");
    expect(accessLevelFromFlags({ allowWrite: true, allowDestructive: true })).toBe("destructive");
  });

  test("assertAccess names the flag that is needed", () => {
    expect(() => assertAccess("read", "write", "x")).toThrow(/--allow-write/);
    expect(() => assertAccess("write", "destructive", "x")).toThrow(/--allow-destructive/);
    expect(() => assertAccess("write", "write", "x")).not.toThrow();
  });
});

describe("composerAccess", () => {
  test.each([
    ["show"],
    ["show", "--direct"],
    ["outdated", "--direct"],
    ["why", "laravel/framework"],
    ["why-not", "php", "9"],
    ["audit"],
    ["validate", "--strict"],
    ["licenses"],
    ["--version"],
    ["-V"],
  ])("%s is read", (...args) => {
    expect(composerAccess(args)).toBe("read");
  });

  test.each([
    ["require", "foo/bar"],
    ["update"],
    ["install"],
    ["remove", "foo/bar"],
    ["req", "foo/bar"], // abbreviation of require
    ["run-script", "test"],
    ["exec", "phpunit"],
    ["config", "secure-http", "false"],
    ["-d", "show", "require", "x"], // option value looks like a subcommand
    ["--working-dir=/tmp", "show"],
    ["--version", "require"],
  ])("%s is write", (...args) => {
    expect(composerAccess(args)).toBe("write");
  });

  test("an empty command is write (fail-safe)", () => {
    expect(composerAccess([])).toBe("write");
  });
});

describe("sqlAccess", () => {
  test.each(["SELECT 1", "SHOW TABLES", "EXPLAIN SELECT 1", "\\dt", "SELECT * FROM logs WHERE msg LIKE '%truncate table%'"])("%s is read", (q) => {
    expect(sqlAccess(q)).toBe("read");
  });

  test.each(["INSERT INTO t VALUES (1)", "UPDATE t SET a = 1", "DELETE FROM t", "ALTER TABLE t ADD c INT"])(
    "%s is write",
    (q) => {
      expect(sqlAccess(q)).toBe("write");
    }
  );

  test.each(["DROP TABLE t", "drop temporary table t", "TRUNCATE t", "TRUNCATE TABLE t", "SELECT 1; TRUNCATE t"])(
    "%s is destructive",
    (q) => {
      expect(sqlAccess(q)).toBe("destructive");
    }
  );

  test("the regex misses a data-modifying CTE — the read-only session has to catch it", () => {
    expect(sqlAccess("WITH x AS (UPDATE t SET a = 1 RETURNING id) SELECT * FROM x")).toBe("read");
  });
});

describe("buildQueryArgs", () => {
  test("postgres read mode sets default_transaction_read_only", () => {
    expect(buildQueryArgs("postgres", "SELECT 1", true)).toEqual([
      "exec",
      "--raw",
      "--",
      "env",
      "PGOPTIONS=-c default_transaction_read_only=on",
      "psql",
      "-v",
      "ON_ERROR_STOP=1",
      "-c",
      "SELECT 1",
    ]);
  });

  test("mysql read mode starts a read-only session", () => {
    expect(buildQueryArgs("mysql", "SELECT 1", true, "db")).toEqual([
      "exec",
      "--raw",
      "--",
      "mysql",
      "--init-command=SET SESSION TRANSACTION READ ONLY",
      "-D",
      "db",
      "-e",
      "SELECT 1",
    ]);
  });

  test("write mode adds no read-only session", () => {
    expect(buildQueryArgs("postgres", "SELECT 1", false)).not.toContain("env");
    expect(buildQueryArgs("mariadb", "SELECT 1", false).join(" ")).not.toMatch(/READ ONLY/);
  });
});
