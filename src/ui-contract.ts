// Shared by the server and the views in src/ui; no Node imports here.

/** Key in a result's `_meta` that carries the data for the tool's UI (meant for the card, not for the model). */
export const UI_DATA_KEY = "ddev-mcp/ui";

/** The MCP Apps views; each is one self-contained HTML file built from src/ui/<view>.ts. */
export const UI_VIEWS = {
  status: { uri: "ui://ddev/status.html", title: "DDEV project status" },
  event: { uri: "ui://ddev/event.html", title: "DDEV project event" },
  table: { uri: "ui://ddev/table.html", title: "DDEV data table" },
} as const;

export type UiView = keyof typeof UI_VIEWS;

/** Read tools a view may call itself (e.g. "Refresh"). Everything else is refused in the view. */
export const UI_CALLABLE_TOOLS = [
  "ddev_project_status",
  "ddev_list_projects",
  "ddev_describe_services",
  "ddev_snapshot_list",
  "ddev_laravel_routes",
  "ddev_laravel_migrations_status",
  "ddev_laravel_log",
  "ddev_laravel_failed_jobs",
] as const;
