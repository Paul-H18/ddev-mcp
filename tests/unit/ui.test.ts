import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import { installFakeDdev, type FakeDdev } from "./helpers/fake-ddev.js";
import { connect } from "./helpers/client.js";
import { makeLaravelApp } from "./helpers/laravel-fixture.js";
import { tools } from "../../src/tools/index.js";
import { UI_CALLABLE_TOOLS, UI_DATA_KEY, UI_VIEWS } from "../../src/ui-resources.js";
import { projectEvent } from "../../src/project-events.js";

// Built by `pretest` (npm run build:ui).
const UI_DIR = join(__dirname, "../../dist/ui");
const UI_TOOLS = [
  "ddev_project_status",
  "ddev_list_projects",
  "ddev_start_project",
  "ddev_stop_project",
  "ddev_restart_project",
  "ddev_describe_services",
  "ddev_snapshot_list",
  "ddev_laravel_routes",
  "ddev_laravel_migrations_status",
  "ddev_laravel_log",
  "ddev_laravel_failed_jobs",
];

let fake: FakeDdev;
type Mcp = Awaited<ReturnType<typeof connect>>;
let plain: Mcp;
let ui: Mcp;

beforeAll(async () => {
  fake = installFakeDdev();
  makeLaravelApp(fake.dir);
  plain = await connect({ allowWriteOperations: true });
  ui = await connect({ allowWriteOperations: true, uiDir: UI_DIR });
});

afterAll(async () => {
  await plain.close();
  await ui.close();
  fake.cleanup();
});

beforeEach(() => fake.reset());

test("the UI build exists (npm run build:ui)", () => {
  for (const view of Object.keys(UI_VIEWS)) expect(existsSync(join(UI_DIR, `${view}.html`))).toBe(true);
});

describe("resources", () => {
  test("every view is a ui:// resource with the MCP Apps MIME type", async () => {
    expect(RESOURCE_MIME_TYPE).toBe("text/html;profile=mcp-app");
    const { resources } = await ui.client.listResources();
    for (const { uri } of Object.values(UI_VIEWS)) {
      const listed = resources.find((r) => r.uri === uri);
      expect(listed?.mimeType).toBe(RESOURCE_MIME_TYPE);
      const read = await ui.client.readResource({ uri });
      expect(read.contents).toHaveLength(1);
      expect(read.contents[0].mimeType).toBe(RESOURCE_MIME_TYPE);
      expect((read.contents[0] as { text: string }).text).toMatch(/^<!doctype html>/);
    }
  });

  test("without uiDir there are no UI resources and no UI metadata on tools", async () => {
    const { resources } = await plain.client.listResources();
    expect(resources.some((r) => r.uri.startsWith("ui://"))).toBe(false);
    const { tools: listed } = await plain.client.listTools();
    expect(listed.some((t) => t._meta?.ui !== undefined)).toBe(false);
  });
});

describe("tools", () => {
  test("exactly the planned tools have a view, and each view exists", () => {
    expect(tools.filter((t) => t.ui).map((t) => t.name).sort()).toEqual([...UI_TOOLS].sort());
    for (const tool of tools) if (tool.ui) expect(UI_VIEWS[tool.ui]).toBeDefined();
  });

  test("_meta.ui.resourceUri points at a registered resource", async () => {
    const { resources } = await ui.client.listResources();
    const uris = new Set(resources.map((r) => r.uri));
    const { tools: listed } = await ui.client.listTools();
    // Laravel tools are listed because the fake project is a Laravel app.
    const withUi = listed.filter((t) => t._meta?.ui !== undefined);
    expect(withUi.map((t) => t.name).sort()).toEqual([...UI_TOOLS].sort());
    for (const tool of withUi) {
      const uri = (tool._meta?.ui as { resourceUri?: string }).resourceUri;
      expect(uri).toMatch(/^ui:\/\/ddev\//);
      expect(uris.has(uri as string)).toBe(true);
    }
  });

  test("views may only call read tools", () => {
    for (const name of UI_CALLABLE_TOOLS) {
      const tool = tools.find((t) => t.name === name);
      expect(tool?.access).toBe("read");
      expect(tool?.annotations("destructive").readOnlyHint).toBe(true);
    }
  });
});

describe("results", () => {
  const P = { project_name: "demo" };
  const calls: [string, Record<string, unknown>][] = [
    ["ddev_project_status", P],
    ["ddev_list_projects", {}],
    ["ddev_describe_services", P],
    ["ddev_snapshot_list", P],
    ["ddev_start_project", P],
    ["ddev_stop_project", P],
    ["ddev_restart_project", P],
    ["ddev_laravel_routes", P],
    ["ddev_laravel_migrations_status", P],
    ["ddev_laravel_log", P],
    ["ddev_laravel_failed_jobs", P],
    ["ddev_db_list_databases", P],
  ];

  test.each(calls)("%s: text is the same with and without UI", async (name, args) => {
    const before = await plain.call(name, args);
    const after = await ui.call(name, args);
    expect(after.text).toBe(before.text);
    expect(after.isError).toBe(before.isError);
    // Without a UI the result carries no UI data at all.
    expect(before.meta?.[UI_DATA_KEY]).toBeUndefined();
  });

  test.each(calls.filter(([name]) => UI_TOOLS.includes(name)))("%s: UI data in _meta", async (name, args) => {
    const result = await ui.call(name, args);
    const data = result.meta?.[UI_DATA_KEY] as Record<string, unknown>;
    expect(data).toMatchObject({ tool: name, ok: !result.isError });
    expect(typeof data.duration_ms).toBe("number");
    expect(Number.isNaN(Date.parse(data.finished_at as string))).toBe(false);
  });

  test("tools without a view get no UI data", async () => {
    const result = await ui.call("ddev_db_list_databases", { project_name: "demo" });
    expect(result.meta?.[UI_DATA_KEY]).toBeUndefined();
  });

  test("a failed call still reports to the event card", async () => {
    const result = await ui.call("ddev_start_project", { project_name: "bad name" });
    expect(result.isError).toBe(true);
    expect(result.meta?.[UI_DATA_KEY]).toMatchObject({ tool: "ddev_start_project", ok: false });
  });
});

describe("HTML files", () => {
  const files = Object.keys(UI_VIEWS).map((view) => [view, readFileSync(join(UI_DIR, `${view}.html`), "utf8")] as const);
  // Strings inside bundled libraries that are never fetched: JSON Schema dialect ids (zod), the SVG
  // namespace, zod's IPv6 check (parses `http://[addr]` in memory) and an example in ext-apps' CSP docs.
  const IDENTIFIERS = /^(https?:\/\/(json-schema\.org\/|www\.w3\.org\/2000\/svg$)|http:\/\/\[\$\{\w+\}\]$|https:\/\/\*\.example\.com$)/;

  test.each(files)("%s.html loads nothing from outside", (_view, html) => {
    expect(html).not.toMatch(/<link\b/i);
    expect(html).not.toMatch(/<script\b[^>]*\bsrc\s*=/i);
    expect(html).not.toMatch(/<(img|iframe|object|embed|source|video|audio)\b/i);
    const style = /<style>([\s\S]*?)<\/style>/.exec(html)?.[1] ?? "";
    expect(style).not.toMatch(/@import|url\s*\(/i);
    const urls = html.match(/[a-z][a-z0-9+.-]*:\/\/[^\s"'`<>)]+/gi) ?? [];
    expect(urls.filter((u) => !IDENTIFIERS.test(u))).toEqual([]);
    // Protocol-relative URLs in strings ("//cdn.example.com/x.js").
    expect(html).not.toMatch(/["'`(]\/\/[a-z0-9-]+\.[a-z]{2,}/i);
    // fetch/XHR/WebSocket would reach the network directly.
    expect(html).not.toMatch(/\bnew WebSocket\(|\bXMLHttpRequest\b|\bfetch\(\s*["'`]https?:/);
  });

  test("view sources never insert markup", () => {
    const dir = join(__dirname, "../../src/ui");
    const sources: string[] = [];
    const walk = (d: string) => {
      for (const f of readdirSync(d)) {
        const p = join(d, f);
        if (statSync(p).isDirectory()) walk(p);
        else if (f.endsWith(".ts")) sources.push(readFileSync(p, "utf8"));
      }
    };
    walk(dir);
    expect(sources.length).toBeGreaterThan(5);
    for (const source of sources) {
      expect(source).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\(|new Function|window\.open/);
    }
  });
});

describe("projectEvent", () => {
  test("reads name and URL from ddev's coloured output", () => {
    const out = "\u001b[32mSuccessfully started demo\u001b[0m\nYour project can be reached at https://demo.ddev.site and http://127.0.0.1:3200.";
    expect(projectEvent("start", out)).toEqual({ kind: "event", action: "start", name: "demo", url: "https://demo.ddev.site" });
  });

  test("stop has no URL", () => {
    expect(projectEvent("stop", "Project demo has been stopped. https://x")).toEqual({ kind: "event", action: "stop", name: "demo" });
  });
});
