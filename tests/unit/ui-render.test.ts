/**
 * @jest-environment jsdom
 */
import { renderStatus } from "../../src/ui/status-view.js";
import { renderEvent } from "../../src/ui/event-view.js";
import { renderTable } from "../../src/ui/table-view.js";
import { labels } from "../../src/ui/shared/i18n.js";
import { canCall, eventSummary, filterRows, safeUrl, statusTone, tableSpec, uiData, type ToolResult } from "../../src/ui/shared/model.js";
import type { ViewHost } from "../../src/ui/shared/view.js";
import { UI_DATA_KEY } from "../../src/ui-contract.js";

// A script URL as test input (built so the linter does not flag the literal).
const JS_URL = ["javascript", "alert(1)"].join(":");
const EVIL = `<img src=x onerror="alert(1)"><script>alert(2)</script>`;

function host(extra: Partial<ViewHost> = {}): ViewHost & { opened: string[] } {
  const opened: string[] = [];
  return { t: labels("en"), tableState: { query: "", chosen: {} }, opened, openLink: (url) => opened.push(url), ...extra };
}

function result(text: string, data?: Record<string, unknown>, isError = false): ToolResult {
  return { content: [{ type: "text", text }], isError, _meta: data ? { [UI_DATA_KEY]: { ok: !isError, ...data } } : undefined };
}

function mountView(render: typeof renderStatus, r: ToolResult | undefined, h: ViewHost): HTMLElement {
  document.body.textContent = "";
  const root = document.createElement("div");
  document.body.appendChild(root);
  render(root, r, h);
  return root;
}

/** No markup from the data made it into the DOM. */
function expectInert(root: HTMLElement) {
  expect(root.querySelector("img, script, iframe, [onerror], [onclick]")).toBeNull();
  expect(root.textContent).toContain(EVIL);
}

describe("escaping", () => {
  test("status card shows an evil project name as text", () => {
    const project = { name: EVIL, status: "running", type: EVIL, primary_url: "https://demo.ddev.site", services: { web: { short_name: EVIL, status: "running" } } };
    const root = mountView(renderStatus, result("…", { kind: "project", data: project }), host({ toolName: "ddev_project_status" }));
    expectInert(root);
  });

  test("project list, event card and tables too", () => {
    const list = mountView(renderStatus, result("…", { kind: "projects", data: [{ name: EVIL, status: "stopped" }] }), host());
    expectInert(list);
    const event = mountView(renderEvent, result("…", { kind: "event", action: "start", name: EVIL, project: EVIL }), host());
    expectInert(event);
    const failed = mountView(renderEvent, result(EVIL, { kind: "event", action: "start", project: "shop" }, true), host());
    expectInert(failed);
    const routes = mountView(
      renderTable,
      result("…", { kind: "routes", data: { routes: [{ method: "GET", uri: EVIL, name: EVIL, action: EVIL }] } }),
      host()
    );
    expectInert(routes);
    const log = mountView(
      renderTable,
      result("…", { kind: "log", data: { groups: [{ level: "error", message: EVIL, count: 1, stack: [EVIL] }] } }),
      host()
    );
    expectInert(log);
  });

  test.each([
    ["services", { project: EVIL, services: [{ name: EVIL, status: EVIL, image: EVIL, host_ports: EVIL, url: JS_URL }] }],
    ["snapshots", { snapshots: [{ name: EVIL, created: EVIL }] }],
    ["migrations", { ran: 1, pending: 0, migrations: [{ name: EVIL, batch: 1, status: EVIL }] }],
    ["failed_jobs", { jobs: [{ id: EVIL, queue: EVIL, class: EVIL, connection: EVIL, failed_at: EVIL, exception: EVIL }] }],
  ])("%s table", (kind, data) => {
    const root = mountView(renderTable, result("…", { kind, data }), host());
    expectInert(root);
    expect(root.querySelector("button.link")).toBeNull();
  });

  test("an error text is shown as text", () => {
    const root = mountView(renderStatus, result(EVIL, {}, true), host());
    expectInert(root);
  });
});

describe("status card", () => {
  test("projects with status dot, services and URLs that open through the host", () => {
    const h = host({ toolName: "ddev_list_projects" });
    const root = mountView(
      renderStatus,
      result("…", {
        kind: "projects",
        data: [
          { name: "shop", status: "running", primary_url: "https://shop.ddev.site" },
          { name: "blog", status: "stopped", primary_url: JS_URL },
        ],
      }),
      h
    );
    expect(root.querySelectorAll(".project")).toHaveLength(2);
    expect(root.querySelector('[data-project="shop"] .dot')?.className).toContain("tone-success");
    expect(root.querySelector('[data-project="blog"] .dot')?.className).toContain("tone-muted");
    const links = root.querySelectorAll<HTMLButtonElement>("button.link");
    expect(links).toHaveLength(1);
    links[0].click();
    expect(h.opened).toEqual(["https://shop.ddev.site/"]);
    // A javascript: URL is only text.
    expect(root.textContent).toContain(JS_URL);
    expect(root.textContent).toContain("via ddev-mcp");
    expect(root.querySelector("svg.logo")).not.toBeNull();
  });

  test("refresh button only when the host offers it", () => {
    const refresh = jest.fn(() => Promise.resolve());
    const root = mountView(renderStatus, result("…", { kind: "projects", data: [] }), host({ refresh }));
    const button = [...root.querySelectorAll("button")].find((b) => b.textContent === "Refresh");
    button?.click();
    expect(refresh).toHaveBeenCalledTimes(1);
    const none = mountView(renderStatus, result("…", { kind: "projects", data: [] }), host());
    expect([...none.querySelectorAll("button")].some((b) => b.textContent === "Refresh")).toBe(false);
  });

  test("German labels for a German host", () => {
    const root = mountView(renderStatus, result("…", { kind: "projects", data: [] }), host({ t: labels("de-DE"), refresh: () => Promise.resolve() }));
    expect(root.textContent).toContain("Aktualisieren");
  });
});

describe("event card", () => {
  test("start: name, duration, result and URL, no buttons except the link", () => {
    const root = mountView(
      renderEvent,
      result("Project started", { kind: "event", action: "start", name: "shop", url: "https://shop.ddev.site", duration_ms: 12_345, finished_at: "2026-12-16T10:00:00Z" }),
      host({ refresh: () => Promise.resolve() })
    );
    expect(root.textContent).toContain("Project shop started");
    expect(root.textContent).toContain("12.3 s");
    expect(root.textContent).toContain("Success");
    const buttons = root.querySelectorAll("button");
    expect([...buttons].map((b) => b.className)).toEqual(["link"]);
  });

  test("failure shows the error", () => {
    const root = mountView(renderEvent, result("ddev failed: boom", { kind: "event", action: "stop", project: "shop" }, true), host({ t: labels("de") }));
    expect(root.textContent).toContain("Projekt shop fehlgeschlagen");
    expect(root.textContent).toContain("ddev failed: boom");
  });
});

describe("tables", () => {
  const routes = {
    kind: "routes",
    data: {
      routes: [
        { method: "GET|HEAD", uri: "/", name: "home", action: "Closure" },
        { method: "POST", uri: "api/users", name: "users.store", action: "UserController@store" },
      ],
    },
  };

  test("routes: search and method filter", () => {
    const root = mountView(renderTable, result("…", routes), host());
    const rows = () => root.querySelectorAll("tbody tr");
    expect(rows()).toHaveLength(2);
    const select = root.querySelector<HTMLSelectElement>('select[data-filter="method"]')!;
    expect([...select.options].map((o) => o.value)).toEqual(["", "GET", "HEAD", "POST"]);
    select.value = "POST";
    select.dispatchEvent(new Event("change"));
    expect(rows()).toHaveLength(1);
    expect(rows()[0].textContent).toContain("api/users");
    select.value = "";
    select.dispatchEvent(new Event("change"));
    const search = root.querySelector<HTMLInputElement>('input[type="search"]')!;
    search.value = "home";
    search.dispatchEvent(new Event("input"));
    expect(rows()).toHaveLength(1);
  });

  test("search and filters survive a redraw; a value that is gone is dropped", () => {
    const h = host();
    const first = mountView(renderTable, result("…", routes), h);
    const search = first.querySelector<HTMLInputElement>('input[type="search"]')!;
    search.value = "api";
    search.dispatchEvent(new Event("input"));
    const select = first.querySelector<HTMLSelectElement>("select")!;
    select.value = "POST";
    select.dispatchEvent(new Event("change"));

    const again = mountView(renderTable, result("…", routes), h);
    expect(again.querySelector<HTMLInputElement>('input[type="search"]')!.value).toBe("api");
    expect(again.querySelector<HTMLSelectElement>("select")!.value).toBe("POST");
    expect(again.querySelectorAll("tbody tr")).toHaveLength(1);

    const onlyGet = { kind: "routes", data: { routes: [{ method: "GET", uri: "api/x", action: "Closure" }] } };
    const refreshed = mountView(renderTable, result("…", onlyGet), h);
    expect(refreshed.querySelector<HTMLSelectElement>("select")!.value).toBe("");
    expect(refreshed.querySelector("tbody")?.textContent).toContain("api/x");
  });

  test("migrations: status filter", () => {
    const spec = tableSpec("migrations", {
      ran: 1,
      pending: 1,
      migrations: [
        { name: "a", batch: 1, status: "Ran" },
        { name: "b", batch: null, status: "Pending" },
      ],
    })!;
    expect(filterRows(spec.rows, "", { status: "Pending" }).map((r) => r.cells.name)).toEqual(["b"]);
    expect(spec.summary).toBe("1 ran · 1 pending");
  });

  test("log: level filter and collapsible stack trace", () => {
    const data = {
      kind: "log",
      data: {
        file: "storage/logs/laravel.log",
        entries_read: 3,
        groups: [
          { level: "ERROR", message: "boom", exception: { class: "RuntimeException", message: "boom", location: "/var/www/html/a.php:1" }, count: 2, stack: ["#0 {main}"] },
          { level: "INFO", message: "hello", count: 1, stack: [] },
        ],
      },
    };
    const root = mountView(renderTable, result("…", data), host());
    expect(root.querySelectorAll("details")).toHaveLength(1);
    expect(root.querySelector("details pre")?.textContent).toContain("#0 {main}");
    const select = root.querySelector<HTMLSelectElement>('select[data-filter="level"]')!;
    expect([...select.options].map((o) => o.value)).toEqual(["", "error", "info"]);
  });

  test("plain text results (no snapshots) are shown as text", () => {
    const root = mountView(renderTable, result("No snapshots.", { kind: "snapshots", data: { snapshots: [] } }), host());
    expect(root.textContent).toContain("No matching rows.");
  });
});

describe("model", () => {
  test("uiData falls back to the JSON text when a client drops _meta", () => {
    const r: ToolResult = { content: [{ type: "text", text: JSON.stringify({ count: 1, routes: [{ uri: "/" }] }) }] };
    expect(uiData(r, "ddev_laravel_routes")).toMatchObject({ ok: true, kind: "routes", data: { count: 1 } });
    const status: ToolResult = { content: [{ type: "text", text: 'DDEV Project Status:\n\n{"name":"shop"}' }] };
    expect(uiData(status, "ddev_project_status")).toMatchObject({ kind: "project", data: { name: "shop" } });
  });

  test.each([
    ["ddev_describe_services", "services", { services: [{ name: "web", status: "running" }] }],
    ["ddev_laravel_migrations_status", "migrations", { ran: 1, pending: 0, migrations: [{ name: "a", status: "Ran" }] }],
    ["ddev_laravel_log", "log", { groups: [{ level: "ERROR", message: "boom", count: 1 }] }],
    ["ddev_laravel_failed_jobs", "failed_jobs", { count: 1, jobs: [{ id: "1", queue: "default" }] }],
  ])("%s without _meta still gives its table", (tool, kind, data) => {
    const found = uiData({ content: [{ type: "text", text: JSON.stringify(data) }] }, tool);
    expect(found).toMatchObject({ ok: true, kind });
    expect(tableSpec(found.kind, found.data)?.rows).toHaveLength(1);
  });

  test("plain-text results without _meta are shown as text, not as an empty list", () => {
    const projects = mountView(renderStatus, result("Found 1 DDEV projects:\n\n• shop (running)"), host({ toolName: "ddev_list_projects" }));
    expect(projects.textContent).toContain("• shop (running)");
    const snapshots = mountView(renderTable, result("1 snapshot(s):\n\n• before"), host({ toolName: "ddev_snapshot_list" }));
    expect(snapshots.textContent).toContain("• before");
  });

  test("the event card prefers the project the server resolved", () => {
    const named = { ok: true, kind: "event", action: "restart", name: "parsed" };
    expect(eventSummary({ ...named, project: "shop" }, "").project).toBe("shop");
    expect(eventSummary({ ...named, project: null }, "").project).toBe("parsed");
  });

  test("only read tools are callable from a view", () => {
    expect(canCall("ddev_project_status")).toBe(true);
    expect(canCall("ddev_start_project")).toBe(false);
    expect(canCall("ddev_db_query")).toBe(false);
    expect(canCall(undefined)).toBe(false);
  });

  test("safeUrl and statusTone", () => {
    expect(safeUrl("https://a.ddev.site")).toBe("https://a.ddev.site/");
    expect(safeUrl(JS_URL)).toBeNull();
    expect(safeUrl("data:text/html,x")).toBeNull();
    expect(statusTone("running")).toBe("success");
    expect(statusTone("paused")).toBe("warning");
    expect(statusTone("stopped")).toBe("muted");
    expect(statusTone("exited")).toBe("danger");
  });
});

test("a failed stop is shown as stop, also without UI data from the tool", () => {
  const r: ToolResult = { isError: true, content: [{ type: "text", text: "boom" }], _meta: { [UI_DATA_KEY]: { tool: "ddev_stop_project", ok: false, project: "shop" } } };
  const root = mountView(renderEvent, r, host());
  expect(root.textContent).toContain("ddev stop");
  expect(root.textContent).toContain("Project shop failed");
  const noMeta = mountView(renderEvent, { isError: true, content: [{ type: "text", text: "boom" }] }, host({ toolName: "ddev_restart_project" }));
  expect(noMeta.textContent).toContain("ddev restart");
});
