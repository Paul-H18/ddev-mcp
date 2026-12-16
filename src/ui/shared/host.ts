// Connects a view to the MCP Apps host (Claude Desktop) via @modelcontextprotocol/ext-apps.
import { App } from "@modelcontextprotocol/ext-apps";
import { clear, h } from "./dom.js";
import { labels } from "./i18n.js";
import { canCall, type ToolResult } from "./model.js";
import type { RenderView, TableState, ViewHost } from "./view.js";

export function mount(name: string, render: RenderView): void {
  const root = document.getElementById("app") ?? document.body.appendChild(h("div"));
  const app = new App({ name: `ddev-mcp ${name}`, version: "1.0.0" });
  let args: Record<string, unknown> = {};
  let result: ToolResult | undefined;
  const tableState: TableState = { query: "", chosen: {} };

  const toolName = (): string | undefined => app.getHostContext()?.toolInfo?.tool.name;

  const draw = () => {
    const context = app.getHostContext();
    document.documentElement.classList.toggle("light", context?.theme === "light");
    const tool = toolName();
    const host: ViewHost = {
      tableState,
      toolName: tool,
      locale: context?.locale,
      t: labels(context?.locale ?? navigator.language),
      refresh: canCall(tool)
        ? async () => {
            // Only read tools from UI_CALLABLE_TOOLS get here; the server checks access again.
            result = (await app.callServerTool({ name: tool, arguments: args })) as ToolResult;
            draw();
          }
        : undefined,
      openLink: (url) => {
        app.openLink({ url }).catch(() => undefined);
      },
    };
    clear(root);
    render(root, result, host);
  };

  app.ontoolinput = (params) => {
    args = params.arguments ?? {};
  };
  app.ontoolresult = (params) => {
    result = params as ToolResult;
    draw();
  };
  app.onhostcontextchanged = () => draw();

  draw();
  app.connect().then(draw, (error: unknown) => console.error("ddev-mcp view could not connect", error));
}
