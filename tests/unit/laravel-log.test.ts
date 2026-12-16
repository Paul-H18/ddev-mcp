import { MAX_MESSAGE, groupEntries, parseLaravelLog } from "../../src/laravel-log.js";

const LOG = String.raw`ending of a cut-off entry
#9 {main}
[2026-12-16 10:00:00] local.INFO: User logged in {"id":1}
[2026-12-16 10:01:00] local.ERROR: it-boom {"exception":"[object] (RuntimeException(code: 0): it-boom at /var/www/html/app/X.php:12)
[stacktrace]
#0 /var/www/html/vendor/laravel/framework/src/Illuminate\\Foo.php(10): App\\X->run()
#1 {main}
"} 
[2026-12-16 10:02:00] local.ERROR: Route [a.b] not defined. {"exception":"[object] (Symfony\\Component\\Routing\\Exception\\RouteNotFoundException(code: 0): Route [a.b] not defined. at /var/www/html/vendor/x.php:3)
[stacktrace]
#0 {main}
"} 
[2026-12-16 10:03:00] local.ERROR: it-boom {"exception":"[object] (RuntimeException(code: 0): it-boom at /var/www/html/app/X.php:12)
[stacktrace]
#0 {main}
"} 
[2026-12-16 10:04:00] testing.WARNING: Multi
line warning
`;

test("parses entries and drops the cut-off start", () => {
  const entries = parseLaravelLog(LOG);
  expect(entries.map((e) => [e.time, e.env, e.level])).toEqual([
    ["2026-12-16 10:00:00", "local", "info"],
    ["2026-12-16 10:01:00", "local", "error"],
    ["2026-12-16 10:02:00", "local", "error"],
    ["2026-12-16 10:03:00", "local", "error"],
    ["2026-12-16 10:04:00", "testing", "warning"],
  ]);
  expect(entries[1]).toMatchObject({
    message: "it-boom",
    exception: { class: "RuntimeException", message: "it-boom", location: "/var/www/html/app/X.php:12" },
  });
  expect(entries[1].stack).toEqual([
    String.raw`#0 /var/www/html/vendor/laravel/framework/src/Illuminate\Foo.php(10): App\X->run()`,
    "#1 {main}",
  ]);
  expect(entries[2].exception?.class).toBe(String.raw`Symfony\Component\Routing\Exception\RouteNotFoundException`);
});

test("groups identical exceptions, newest first", () => {
  const groups = groupEntries(parseLaravelLog(LOG));
  expect(groups[0]).toMatchObject({ level: "warning", count: 1 });
  const boom = groups.find((g) => g.exception?.message === "it-boom");
  expect(boom).toMatchObject({ count: 2, first_seen: "2026-12-16 10:01:00", last_seen: "2026-12-16 10:03:00" });
  expect(groups).toHaveLength(4);
});

test("level and limit filter the groups", () => {
  const groups = groupEntries(parseLaravelLog(LOG), { level: "error", limit: 1 });
  expect(groups).toHaveLength(1);
  expect(groups[0].exception?.message).toBe("it-boom");
});

test("stack traces are cut to 15 frames", () => {
  const frames = Array.from({ length: 40 }, (_, i) => `#${i} frame`).join("\n");
  const [entry] = parseLaravelLog(
    `[2026-12-16 10:00:00] local.ERROR: x {"exception":"[object] (E(code: 0): x at /a.php:1)\n[stacktrace]\n${frames}\n"}`
  );
  expect(entry.stack).toHaveLength(15);
});

test("empty or foreign text gives no entries", () => {
  expect(parseLaravelLog("")).toEqual([]);
  expect(parseLaravelLog("no laravel log here\n")).toEqual([]);
});

test("exception locations may contain spaces (code run through eval, e.g. tinker)", () => {
  const [entry] = parseLaravelLog(
    `[2026-12-16 10:00:00] local.ERROR: it-boom {"exception":"[object] (RuntimeException(code: 0): it-boom at /var/www/html/vendor/psy/psysh/src/ExecutionClosure.php(41) : eval()'d code:1)\n[stacktrace]\n#0 {main}\n"}`
  );
  expect(entry.exception).toEqual({
    class: "RuntimeException",
    message: "it-boom",
    location: "/var/www/html/vendor/psy/psysh/src/ExecutionClosure.php(41) : eval()'d code:1",
  });
});

test("a huge hostile entry is parsed quickly", () => {
  const hostile = "[object] (A(code: 0): ".repeat(50_000);
  const start = Date.now();
  parseLaravelLog(`[2026-12-16 10:00:00] local.ERROR: ${hostile}\n${" ".repeat(100_000)}{"exception":x`);
  expect(Date.now() - start).toBeLessThan(2_000);
});

test("secrets in log messages are masked", () => {
  const [entry] = parseLaravelLog("[2026-12-16 10:00:00] local.INFO: login password=hunter2 Bearer abcdefghijkl");
  expect(entry.message).toBe("login password=******** Bearer ********");
});

/** A failed bulk insert as Laravel logs it: the SQL is in the message and again in the exception. */
function sqlError(rows: number, context = ""): string {
  const hash = `$2y$12$${"a".repeat(53)}`;
  const values = Array.from({ length: rows }, (_, i) => `(Last ${i}, ${hash}, look at x:${i})`).join(", ");
  const sql = `SQLSTATE[HY000]: no default value (SQL: insert into users values ${values})`;
  return `[2026-12-16 10:00:00] local.ERROR: ${sql} {${context}"exception":"[object] (Illuminate\\\\Database\\\\QueryException(code: HY000): ${sql} at /var/www/html/Connection.php:856)\n[stacktrace]\n#0 {main}\n"}`;
}

test.each([100, 2_000])("a very long exception (%i rows) is recognised, cut and masked", (rows) => {
  const [group] = groupEntries(parseLaravelLog(sqlError(rows)));
  expect(group.exception).toMatchObject({
    class: String.raw`Illuminate\Database\QueryException`,
    location: "/var/www/html/Connection.php:856",
  });
  for (const message of [group.message, group.exception?.message ?? ""]) {
    expect(message).toMatch(/^SQLSTATE\[HY000\]: no default value/);
    expect(message).toMatch(/… \[truncated\]$/);
    expect(message.length).toBeLessThan(MAX_MESSAGE + 20);
    expect(message).not.toContain("$2y$");
    expect(message).not.toContain('"exception"');
  }
  expect(group.stack).toEqual(["#0 {main}"]);
});

test("other context before the exception is dropped with it", () => {
  const [entry] = parseLaravelLog(sqlError(1, '"userId":1,'));
  expect(entry.exception).toBeDefined();
  expect(entry.message).toBe(entry.exception?.message);
});

test("an exception message may span lines", () => {
  const [entry] = parseLaravelLog(
    `[2026-12-16 10:00:00] local.ERROR: one\ntwo {"exception":"[object] (E(code: 0): one\ntwo at /a.php:1)\n[stacktrace]\n#0 {main}\n"}`
  );
  expect(entry.message).toBe("one");
  expect(entry.exception).toEqual({ class: "E", message: "one\ntwo", location: "/a.php:1" });
});

test("long messages that differ only after the cut stay separate groups", () => {
  const line = (end: string) => `[2026-12-16 10:00:00] local.ERROR: ${"x".repeat(MAX_MESSAGE)}${end}`;
  expect(groupEntries(parseLaravelLog(`${line("a")}\n${line("b")}`))).toHaveLength(2);
});
