import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseWebExtras, readWebExtras } from "../../src/ddev-config.js";
import { writeFiles } from "./helpers/node-fixture.js";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "ddev-mcp-config-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const daemon = (name: string) => `web_extra_daemons:\n  - name: ${name}\n    command: "npm run dev"\n    directory: /var/www/html\n`;

test("daemons and ports, with numbers given as strings", () => {
  expect(
    parseWebExtras(`${daemon("next")}web_extra_exposed_ports:\n  - name: next\n    container_port: 3000\n    http_port: "80"\n    https_port: 443\n`)
  ).toEqual({
    override: false,
    daemons: [{ name: "next", command: "npm run dev", directory: "/var/www/html" }],
    ports: [{ name: "next", containerPort: 3000, httpPort: 80, httpsPort: 443 }],
  });
});

test.each([
  ["broken YAML", "web_extra_daemons: [\n  - {"],
  ["a map instead of a list", 'web_extra_daemons:\n  command: "x"\n  directory: /var/www/html\n'],
  ["incomplete entries", "web_extra_daemons:\n  - name: x\nweb_extra_exposed_ports:\n  - name: y\n  - 3\n"],
  ["an empty file", ""],
  ["a plain string", "hello"],
])("%s gives nothing and does not throw", (_name, yaml) => {
  expect(parseWebExtras(yaml)).toMatchObject({ daemons: [], ports: [] });
});

test("config.*.yaml is appended in name order", () => {
  writeFiles(dir, { ".ddev/config.yaml": daemon("main"), ".ddev/config.b.yaml": daemon("b"), ".ddev/config.a.yml": daemon("a"), ".ddev/other.yaml": daemon("no") });
  expect(readWebExtras(dir).daemons.map((d) => d.name)).toEqual(["main", "a", "b"]);
});

test("override_config replaces the list", () => {
  writeFiles(dir, { ".ddev/config.yaml": daemon("main"), ".ddev/config.z.yaml": `override_config: true\n${daemon("z")}` });
  expect(readWebExtras(dir).daemons.map((d) => d.name)).toEqual(["z"]);
});

test("a project without .ddev has no extras", () => {
  expect(readWebExtras(join(dir, "missing"))).toEqual({ daemons: [], ports: [] });
});
