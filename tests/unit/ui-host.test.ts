/**
 * @jest-environment jsdom
 */
import { mount } from "../../src/ui/shared/host.js";
import { renderTable } from "../../src/ui/table-view.js";
import { renderEvent } from "../../src/ui/event-view.js";
import { UI_DATA_KEY } from "../../src/ui-contract.js";

interface FakeApp {
  context: { theme?: string; locale?: string; toolInfo?: { tool: { name: string } } };
  ontoolinput?: (params: { arguments?: Record<string, unknown> }) => void;
  ontoolresult?: (params: unknown) => void;
  onhostcontextchanged?: () => void;
  callServerTool: jest.Mock;
}

const apps: FakeApp[] = [];

// The real App needs a host window; this one only records what the view wires up.
jest.mock("@modelcontextprotocol/ext-apps", () => ({
  App: class {
    context = {};
    callServerTool = jest.fn();
    constructor() {
      apps.push(this as unknown as FakeApp);
    }
    getHostContext() {
      return this.context;
    }
    openLink() {
      return Promise.resolve({});
    }
    connect() {
      return Promise.resolve();
    }
  },
}));

const routes = (...uris: string[]) => ({
  content: [{ type: "text", text: "…" }],
  _meta: { [UI_DATA_KEY]: { ok: true, kind: "routes", data: { routes: uris.map((uri) => ({ method: "GET", uri })) } } },
});

function start(render: typeof renderTable, tool: string): FakeApp {
  document.body.innerHTML = '<div id="app"></div>';
  mount("test", render);
  const app = apps[apps.length - 1];
  app.context = { theme: "dark", locale: "en", toolInfo: { tool: { name: tool } } };
  return app;
}

const button = (text: string) => [...document.querySelectorAll("button")].find((b) => b.textContent === text);
const search = () => document.querySelector<HTMLInputElement>('input[type="search"]')!;

test("refresh repeats the call with the same arguments and keeps the search", async () => {
  const app = start(renderTable, "ddev_laravel_routes");
  app.ontoolinput?.({ arguments: { project_name: "shop" } });
  app.ontoolresult?.(routes("api/a", "web"));
  search().value = "api";
  search().dispatchEvent(new Event("input"));

  app.callServerTool.mockResolvedValue(routes("api/a", "api/b", "web"));
  button("Refresh")?.click();
  await new Promise((resolve) => setTimeout(resolve, 0));

  expect(app.callServerTool).toHaveBeenCalledWith({ name: "ddev_laravel_routes", arguments: { project_name: "shop" } });
  expect(search().value).toBe("api");
  expect(document.querySelectorAll("tbody tr")).toHaveLength(2);
});

test("a theme change redraws in the new theme and keeps the search", () => {
  const app = start(renderTable, "ddev_laravel_routes");
  app.ontoolresult?.(routes("api/a", "web"));
  search().value = "web";
  search().dispatchEvent(new Event("input"));
  app.context = { ...app.context, theme: "light" };
  app.onhostcontextchanged?.();
  expect(document.documentElement.classList.contains("light")).toBe(true);
  expect(search().value).toBe("web");
  expect(document.querySelectorAll("tbody tr")).toHaveLength(1);
});

test("write tools get no refresh", () => {
  const app = start(renderEvent, "ddev_start_project");
  app.ontoolresult?.({ content: [{ type: "text", text: "ok" }], _meta: { [UI_DATA_KEY]: { ok: true, kind: "event", action: "start" } } });
  expect(button("Refresh")).toBeUndefined();
  expect(app.callServerTool).not.toHaveBeenCalled();
});
