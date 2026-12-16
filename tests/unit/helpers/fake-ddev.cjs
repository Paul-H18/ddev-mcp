#!/usr/bin/env node
// Fake `ddev` binary for unit tests. Records its argv (one JSON line per call)
// and answers the few commands the server needs. It never runs a shell, so any
// side effect of a payload can only come from the code under test.
// eslint-disable-next-line @typescript-eslint/no-require-imports -- plain CommonJS script run as a binary
const fs = require("node:fs");

const argv = process.argv.slice(2);
if (process.env.FAKE_DDEV_LOG) {
  fs.appendFileSync(process.env.FAKE_DDEV_LOG, `${JSON.stringify({ args: argv, cwd: process.cwd() })  }\n`);
}
// Global flag; the answers below do not depend on it.
const args = argv[0] === "--skip-hooks" ? argv.slice(1) : argv;

const project = (name) => ({
  name,
  status: process.env.FAKE_DDEV_STATUS || "running",
  type: "laravel",
  approot: process.env.FAKE_DDEV_ROOT || process.cwd(),
  shortroot: "~/fake",
  primary_url: `https://${name}.ddev.site`,
  database_type: process.env.FAKE_DDEV_DBTYPE || "mysql",
  mailpit_https_url: `https://${name}.ddev.site:8026`,
  services: {
    web: { short_name: "web", status: "running", image: "ddev/ddev-webserver", exposed_ports: "80,443", https_url: `https://${name}.ddev.site` },
    db: { short_name: "db", status: "running", image: "ddev/ddev-dbserver-mysql-8.0", exposed_ports: "3306" },
  },
  // Extra or replaced fields, e.g. webserver_type.
  ...JSON.parse(process.env.FAKE_DDEV_DESCRIBE || "{}"),
});

// Scripted answers for `ddev exec`: [{ match, stdout?, stderr?, exit? }]; the
// first whose `match` occurs in the joined arguments wins.
const scripted =
  args[0] === "exec" && JSON.parse(process.env.FAKE_DDEV_EXEC || "[]").find((answer) => args.join(" ").includes(answer.match));

const MAIL = {
  ID: "abc123",
  Subject: "Welcome",
  From: { Name: "App", Address: "app@example.test" },
  To: [{ Name: "", Address: "user@example.test" }],
  Created: "2026-12-15T10:00:00Z",
  Text: "Hello, confirm here: https://app.ddev.site/confirm?token=1.",
  HTML: '<a href="https://app.ddev.site/confirm?token=1&amp;x=2">Confirm</a> <a href="mailto:a@b.c">m</a>',
};

// `ddev exec … -- php artisan <command> --no-interaction --no-ansi …`
const artisanAt = args.indexOf("artisan");
const artisanCommand = artisanAt > 0 && args[artisanAt - 1] === "php" ? args[artisanAt + 1] : undefined;
// `ddev exec … -- [timeout …] php -r <script> -- <args>`
const phpScriptAt = args.indexOf("-r");
const RESULT = "__DDEV_MCP_RESULT__";

const ARTISAN = {
  list: () => JSON.stringify({ commands: ["migrate", "migrate:fresh", "db:wipe", "make:model", "optimize:clear", "about"].map((name) => ({ name })) }),
  about: () =>
    args.includes("--only=drivers")
      ? JSON.stringify({ drivers: { database: process.env.FAKE_DDEV_DB_DRIVER || "mysql" } })
      : `Warning: something on boot\n${JSON.stringify({ environment: { laravel_version: "13.0.0" } })}`,
  // Laravel 13 prints [] when no route matches.
  "route:list": () =>
    process.env.FAKE_DDEV_NO_ROUTES ? "[]" : JSON.stringify([{ method: "GET|HEAD", uri: "/", name: null, action: "Closure" }]),
  "migrate:status": () =>
    " Migration name .. Batch / Status \n 0001_01_01_000000_create_users_table ....... [1] Ran \n 2026_12_16_000000_create_posts_table ....... Pending \n",
  "schedule:list": () => "[]",
  "queue:failed": () => JSON.stringify([{ id: "5b9c", connection: "database", queue: "default", class: "App\\Jobs\\X", failed_at: "2026-12-16", token: "abc" }]),
  "model:show": () => JSON.stringify({ class: "App\\Models\\User", attributes: [] }),
  "horizon:status": () =>
    process.env.FAKE_DDEV_HORIZON_INACTIVE
      ? (process.stdout.write("Horizon is inactive.\n"), process.stderr.write("Failed to execute command: exit status 2\n"), process.exit(1))
      : "Horizon is running.",
  test: () =>
    process.env.FAKE_DDEV_TESTS_FAIL
      ? (process.stdout.write("FAILED Tests\\Feature\\ExampleTest\nTests: 1 failed\n"), process.stderr.write("Failed to execute command: exit status 1\n"), process.exit(1))
      : "Tests: 2 passed",
  "horizon:supervisors": () => "",
};

const curlUrl = () => args.find((a) => a.startsWith("http://127.0.0.1:8025/")) || "";

if (scripted) {
  process.stdout.write(scripted.stdout || "");
  process.stderr.write(scripted.stderr || "");
  if (scripted.exit) {
    // Like ddev: the command's exit code and one more line on stderr.
    process.stderr.write(`Failed to execute command \`${args.slice(args.indexOf("--") + 1).join(" ")}\`: exit status ${scripted.exit}\n`);
    process.exit(scripted.exit);
  }
} else if ((args[0] === "list" || args[0] === "describe") && process.env.FAKE_DDEV_DOWN) {
  process.stderr.write("Docker is not running\n");
  process.exit(1);
} else if (artisanCommand !== undefined && args.includes("FAIL")) {
  process.stderr.write("simulated artisan failure\n");
  process.exit(1);
} else if (artisanCommand !== undefined) {
  const answer = ARTISAN[artisanCommand];
  process.stdout.write(answer ? `${answer()}\n` : "ok\n");
} else if (args[0] === "exec" && phpScriptAt > 0) {
  if (process.env.FAKE_DDEV_PHP_TIMEOUT) {
    process.stderr.write("Failed to execute command: exit status 137\n");
    process.exit(1);
  }
  // Echo the script arguments; FAKE_DDEV_PHP_RESULT replaces the result. The
  // config of "database" (safety snapshot check) has its own answer.
  const scriptArgs = args.slice(args.indexOf("--", phpScriptAt) + 1);
  const database = {
    default: "mysql",
    connections: {
      mysql: { driver: process.env.FAKE_DDEV_DB_DRIVER || "mysql", host: process.env.FAKE_DDEV_DB_HOST || "db" },
      external: { driver: "mysql", host: "db.example.com" },
    },
  };
  const result =
    scriptArgs.length === 1 && scriptArgs[0] === "database" && !process.env.FAKE_DDEV_PHP_RESULT
      ? JSON.stringify(database)
      : process.env.FAKE_DDEV_PHP_RESULT || JSON.stringify(scriptArgs);
  process.stdout.write(`booting\n${RESULT}\n${result}`);
} else if (args[0] === "describe" && args[1] === "-j") {
  const name = args[2] || "current";
  if (name === "missing") {
    process.stderr.write(`could not find project ${name}\n`);
    process.exit(1);
  }
  process.stdout.write(`${JSON.stringify({ level: "info", raw: project(name) })  }\n`);
} else if (args[0] === "list" && args[1] === "-j") {
  process.stdout.write(`${JSON.stringify({ raw: [project("fake-one"), project("fake-two")] })  }\n`);
} else if (args[0] === "snapshot" && args.includes("--list")) {
  const list = process.env.FAKE_DDEV_NO_SNAPSHOTS
    ? null
    : process.env.FAKE_DDEV_SNAPSHOTS_NO_DATES
    ? ["older", "newer"]
    : [
        { name: "older", created: "2026-01-01T00:00:00Z" },
        { name: "newer", created: "2026-02-01T00:00:00Z" },
      ];
  process.stdout.write(`${JSON.stringify({ raw: { demo: list } })}\n`);
} else if (args[0] === "snapshot" && args[1] !== "restore" && process.env.FAKE_DDEV_SNAPSHOT_FAIL) {
  process.stderr.write("snapshot failed\n");
  process.exit(1);
} else if (args[0] === "logs") {
  process.stdout.write("2026-12-15T10:00:02.000000000Z GET /index.php 200\n");
  process.stderr.write("2026-12-15T10:00:01.000000000Z PHP Warning: something\n");
} else if (args.includes("curl") && curlUrl().includes("/messages?")) {
  process.stdout.write(JSON.stringify({ total: 1, messages: [{ ...MAIL, Text: undefined, HTML: undefined, Snippet: "Hello" }] }));
} else if (args.includes("curl") && curlUrl().includes("/message/") && process.env.FAKE_DDEV_MAILPIT_EMPTY) {
  process.stderr.write("curl: (22) The requested URL returned error: 404\n");
  process.exit(22);
} else if (args.includes("curl") && curlUrl().includes("/message/")) {
  process.stdout.write(JSON.stringify(MAIL));
} else if (args.includes("FAIL")) {
  process.stderr.write("simulated failure\n");
  process.exit(2);
} else {
  process.stdout.write("ok\n");
}
