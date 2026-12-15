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
  status: "running",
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
});

const MAIL = {
  ID: "abc123",
  Subject: "Welcome",
  From: { Name: "App", Address: "app@example.test" },
  To: [{ Name: "", Address: "user@example.test" }],
  Created: "2026-12-15T10:00:00Z",
  Text: "Hello, confirm here: https://app.ddev.site/confirm?token=1.",
  HTML: '<a href="https://app.ddev.site/confirm?token=1&amp;x=2">Confirm</a> <a href="mailto:a@b.c">m</a>',
};

const curlUrl = () => args.find((a) => a.startsWith("http://127.0.0.1:8025/")) || "";

if (args[0] === "describe" && args[1] === "-j") {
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
