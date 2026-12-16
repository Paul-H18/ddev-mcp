import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import { installFakeDdev, type FakeDdev } from "./helpers/fake-ddev.js";
import { connect } from "./helpers/client.js";
import { makeLaravelApp } from "./helpers/laravel-fixture.js";
import { tools } from "../../src/tools/index.js";
import { UI_CALLABLE_TOOLS, UI_DATA_KEY, UI_VIEWS } from "../../src/ui-contract.js";
import { builtUiDir } from "../../src/ui-resources.js";
import { projectRows, tableSpec } from "../../src/ui/shared/model.js";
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
  mkdirSync(join(fake.dir, "storage", "logs"), { recursive: true });
  writeFileSync(join(fake.dir, "storage", "logs", "laravel.log"), "[2026-12-16 10:00:00] local.ERROR: boom\n");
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

  test("the callable tools are exactly those with a status or table view", () => {
    const refreshable = tools.filter((t) => t.ui === "status" || t.ui === "table").map((t) => t.name);
    expect([...UI_CALLABLE_TOOLS].sort()).toEqual(refreshable.sort());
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

  // What the views read from the real server results: kind, shape and the rows made of it.
  const uiOf = async (name: string, args: Record<string, unknown> = P) =>
    (await ui.call(name, args)).meta?.[UI_DATA_KEY] as Record<string, unknown>;

  test("ddev_project_status: kind and data", async () => {
    const data = await uiOf("ddev_project_status");
    expect(data).toMatchObject({ kind: "project", project: "demo", data: { name: "demo", status: "running" } });
    expect(projectRows(data.data)).toMatchObject([
      { name: "demo", status: "running", urls: ["https://demo.ddev.site"], services: [{ name: "web" }, { name: "db" }] },
    ]);
  });

  test("ddev_list_projects: only the fields the card shows", async () => {
    const data = await uiOf("ddev_list_projects", {});
    expect(data.kind).toBe("projects");
    const projects = data.data as Record<string, unknown>[];
    expect(projects.map((p) => p.name)).toEqual(["fake-one", "fake-two"]);
    const shown = ["name", "status", "status_desc", "type", "primary_url", "shortroot", "approot"];
    for (const p of projects) expect(Object.keys(p).filter((key) => !shown.includes(key))).toEqual([]);
    expect(projectRows(projects)[0]).toMatchObject({ location: "~/fake", type: "laravel", urls: ["https://fake-one.ddev.site"] });
  });

  test.each([
    ["ddev_describe_services", "services", { name: "web", status: "running", url: "https://demo.ddev.site" }],
    ["ddev_snapshot_list", "snapshots", { name: "newer", created: "2026-02-01T00:00:00Z" }],
    ["ddev_laravel_routes", "routes", { method: "GET HEAD", uri: "/", action: "Closure" }],
    ["ddev_laravel_migrations_status", "migrations", { name: "2026_12_16_000000_create_posts_table", status: "Pending" }],
    ["ddev_laravel_log", "log", { level: "error", message: "boom", count: "1" }],
    ["ddev_laravel_failed_jobs", "failed_jobs", { id: "5b9c", queue: "default", job: "App\\Jobs\\X" }],
  ])("%s: kind %s and a table row from its data", async (name, kind, cells) => {
    const data = await uiOf(name);
    expect(data.kind).toBe(kind);
    const rows = tableSpec(kind, data.data)?.rows.map((r) => r.cells);
    expect(rows).toContainEqual(expect.objectContaining(cells));
  });

  test.each(["start", "stop", "restart"])("ddev_%s_project: event with its action", async (action) => {
    expect(await uiOf(`ddev_${action}_project`)).toMatchObject({ kind: "event", action, project: "demo", ok: true });
  });

  test("single-project mode: views work, the project is the configured one", async () => {
    const single = await connect({ defaultProjectName: "demo", uiDir: UI_DIR });
    try {
      const result = await single.call("ddev_project_status");
      expect(result.meta?.[UI_DATA_KEY]).toMatchObject({ kind: "project", project: "demo" });
      const { tools: listed } = await single.client.listTools();
      expect(listed.find((t) => t.name === "ddev_project_status")?._meta?.ui).toBeDefined();
      expect(listed.some((t) => t.name === "ddev_list_projects")).toBe(false);
    } finally {
      await single.close();
    }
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

describe("missing HTML", () => {
  let dir: string;
  beforeEach(() => (dir = mkdtempSync(join(tmpdir(), "ddev-mcp-ui-"))));
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  test("builtUiDir wants every view", () => {
    expect(builtUiDir(UI_DIR)).toBe(UI_DIR);
    expect(builtUiDir(join(dir, "nowhere"))).toBeUndefined();
    // `npm run dev`: src/ui exists but holds only sources.
    expect(builtUiDir(join(__dirname, "../../src/ui"))).toBeUndefined();
    copyFileSync(join(UI_DIR, "status.html"), join(dir, "status.html"));
    expect(builtUiDir(dir)).toBeUndefined();
  });

  test("a file that disappears fails only its resource", async () => {
    const mcp = await connect({ uiDir: dir });
    try {
      await expect(mcp.client.readResource({ uri: UI_VIEWS.status.uri })).rejects.toThrow();
      expect((await mcp.call("ddev_project_status", { project_name: "demo" })).isError).toBe(false);
    } finally {
      await mcp.close();
    }
  });
});

describe("projectEvent", () => {
  test("restart: the name comes from the final message, not from \"Restarting project\"", () => {
    const out = "Restarting project demo...\nRestarted demo\nYour project can be reached at https://demo.ddev.site";
    expect(projectEvent("restart", out)).toEqual({ kind: "event", action: "restart", name: "demo", url: "https://demo.ddev.site" });
  });

  test("output without a known message gives no name and no URL", () => {
    expect(projectEvent("restart", "Restarting project demo...")).toEqual({ kind: "event", action: "restart" });
    expect(projectEvent("start", "")).toEqual({ kind: "event", action: "start" });
  });

  test("reads name and URL from ddev's coloured output", () => {
    const out = "\u001b[32mSuccessfully started demo\u001b[0m\nYour project can be reached at https://demo.ddev.site and http://127.0.0.1:3200.";
    expect(projectEvent("start", out)).toEqual({ kind: "event", action: "start", name: "demo", url: "https://demo.ddev.site" });
  });

  test("stop has no URL", () => {
    expect(projectEvent("stop", "Project demo has been stopped. https://x")).toEqual({ kind: "event", action: "stop", name: "demo" });
  });
});
