// Pure data handling for the views (no DOM), so Jest can test it directly.
import { UI_CALLABLE_TOOLS, UI_DATA_KEY } from "../../ui-contract.js";

/** The parts of a CallToolResult the views use. */
export interface ToolResult {
  content?: { type: string; text?: string }[];
  isError?: boolean;
  _meta?: Record<string, unknown>;
}

export interface UiData {
  tool?: string;
  ok: boolean;
  finished_at?: string;
  duration_ms?: number;
  project?: string | null;
  kind?: string;
  data?: unknown;
  action?: string;
  name?: string;
  url?: string;
}

const TOOL_KINDS: Record<string, string> = {
  ddev_project_status: "project",
  ddev_list_projects: "projects",
  ddev_start_project: "event",
  ddev_stop_project: "event",
  ddev_restart_project: "event",
  ddev_describe_services: "services",
  ddev_snapshot_list: "snapshots",
  ddev_laravel_routes: "routes",
  ddev_laravel_migrations_status: "migrations",
  ddev_laravel_log: "log",
  ddev_laravel_failed_jobs: "failed_jobs",
};

export function resultText(result: ToolResult): string {
  return (result.content ?? [])
    .map((c) => (c.type === "text" && typeof c.text === "string" ? c.text : ""))
    .join("\n")
    .trim();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function str(value: unknown): string | undefined {
  return typeof value === "string" && value !== "" ? value : undefined;
}

/**
 * The view data of a result: `_meta` from ddev-mcp, or, if a client drops
 * `_meta`, whatever can be read from the text (most results are JSON).
 */
export function uiData(result: ToolResult, toolName?: string): UiData {
  const meta = result._meta?.[UI_DATA_KEY];
  if (isRecord(meta)) return { ...(meta as Partial<UiData>), ok: meta.ok !== false && result.isError !== true };

  const ok = result.isError !== true;
  const tool = toolName;
  const kind = tool ? TOOL_KINDS[tool] : undefined;
  if (kind === "event") return { ok, tool, kind };
  const text = resultText(result);
  if (!ok || !kind) return { ok, tool, kind };
  const json = text.replace(/^DDEV Project Status:\s*/, "");
  try {
    const parsed: unknown = JSON.parse(json);
    return { ok, tool, kind, data: parsed };
  } catch {
    return { ok, tool, kind };
  }
}

/** Only read tools from a fixed list may be called from a view. */
export function canCall(toolName: string | undefined): toolName is string {
  return typeof toolName === "string" && (UI_CALLABLE_TOOLS as readonly string[]).includes(toolName);
}

/** An http(s) URL that can be opened, or null. Anything else is only shown as text. */
export function safeUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : null;
  } catch {
    return null;
  }
}

export type Tone = "success" | "warning" | "danger" | "info" | "muted";

export function statusTone(status: string | undefined): Tone {
  const s = (status ?? "").toLowerCase();
  if (/^(running|healthy|ok|ran)\b/.test(s)) return "success";
  if (/paused|starting|pending|unhealthy|warning/.test(s)) return "warning";
  if (/error|fail|exited|dead|critical|alert|emergency/.test(s)) return "danger";
  if (/stopped|not running|absent|off/.test(s)) return "muted";
  return "info";
}

export interface ServiceRow {
  name: string;
  status: string;
  url?: string;
}

export interface ProjectRow {
  name: string;
  status: string;
  type?: string;
  location?: string;
  urls: string[];
  services: ServiceRow[];
}

function projectRow(raw: Record<string, unknown>): ProjectRow {
  const urls = new Set<string>();
  const primary = str(raw.primary_url);
  if (primary && primary !== "N/A") urls.add(primary);
  if (Array.isArray(raw.urls)) for (const u of raw.urls) if (typeof u === "string") urls.add(u);
  const services: ServiceRow[] = [];
  if (isRecord(raw.services)) {
    for (const [key, value] of Object.entries(raw.services)) {
      if (!isRecord(value)) continue;
      services.push({
        name: str(value.short_name) ?? key,
        status: str(value.status) ?? "unknown",
        url: str(value.https_url) ?? str(value.http_url),
      });
    }
  }
  return {
    name: str(raw.name) ?? "?",
    status: str(raw.status_desc) ?? str(raw.status) ?? "unknown",
    type: str(raw.type),
    location: str(raw.shortroot) ?? str(raw.approot),
    urls: [...urls],
    services,
  };
}

/** Projects of a status (one project) or list result. */
export function projectRows(data: unknown): ProjectRow[] {
  if (Array.isArray(data)) return data.filter(isRecord).map(projectRow);
  if (isRecord(data)) return [projectRow(data)];
  return [];
}

export interface EventSummary {
  action: "start" | "stop" | "restart";
  project: string;
  ok: boolean;
  time?: string;
  durationMs?: number;
  url?: string;
  error?: string;
}

export function eventSummary(data: UiData, text: string): EventSummary {
  // A failed call has no action from the tool; the tool name still tells which one it was.
  const named = data.action ?? /^ddev_(start|stop|restart)_project$/.exec(data.tool ?? "")?.[1];
  const action = named === "stop" || named === "restart" ? named : "start";
  return {
    action,
    // The name the server resolved wins over the one parsed from ddev's output.
    project: data.project ?? data.name ?? "",
    ok: data.ok,
    time: data.finished_at,
    durationMs: typeof data.duration_ms === "number" ? data.duration_ms : undefined,
    url: data.ok ? (safeUrl(data.url) ?? undefined) : undefined,
    error: data.ok ? undefined : text,
  };
}

export function formatDuration(ms: number | undefined): string {
  if (ms === undefined || !Number.isFinite(ms)) return "–";
  if (ms < 1000) return `${Math.round(ms)} ms`;
  const s = ms / 1000;
  if (s < 60) return `${s.toFixed(1)} s`;
  return `${Math.floor(s / 60)} min ${Math.round(s % 60)} s`;
}

export function formatTime(iso: string | undefined, locale?: string): string {
  if (!iso) return "–";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "–";
  return date.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

// ---- Tables ----

export interface Column {
  key: string;
  label: string;
  mono?: boolean;
  numeric?: boolean;
  /** The column holds a status and gets a coloured badge. */
  badge?: boolean;
}

export interface Row {
  cells: Record<string, string>;
  /** Values a filter matches on (e.g. all methods of a route). */
  facets: Record<string, string[]>;
  /** Collapsible detail (stack trace). */
  detail?: string;
  url?: string;
}

export interface Filter {
  key: string;
  label: string;
  options: string[];
}

export interface TableSpec {
  kind: string;
  title: string;
  columns: Column[];
  rows: Row[];
  filters: Filter[];
  /** Short summary line, e.g. "12 ran, 1 pending". */
  summary?: string;
}

function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function cell(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) return value.map(cell).join(", ");
  return JSON.stringify(value);
}

function distinct(rows: Row[], key: string): string[] {
  return [...new Set(rows.flatMap((r) => r.facets[key] ?? []))].sort();
}

const LOG_ORDER = ["emergency", "alert", "critical", "error", "warning", "notice", "info", "debug"];

export function tableSpec(kind: string | undefined, data: unknown): TableSpec | null {
  const d = isRecord(data) ? data : {};
  switch (kind) {
    case "routes": {
      const rows: Row[] = list(d.routes).filter(isRecord).map((r) => {
        const methods = cell(r.method).split("|").filter(Boolean);
        return {
          cells: { method: methods.join(" "), uri: cell(r.uri), name: cell(r.name), action: cell(r.action), middleware: cell(r.middleware) },
          facets: { method: methods },
        };
      });
      return {
        kind,
        title: "Routes",
        columns: [
          { key: "method", label: "Method", mono: true },
          { key: "uri", label: "URI", mono: true },
          { key: "name", label: "Name", mono: true },
          { key: "action", label: "Action", mono: true },
        ],
        rows,
        filters: [{ key: "method", label: "Method", options: distinct(rows, "method") }],
        summary: `${rows.length}`,
      };
    }
    case "migrations": {
      const rows: Row[] = list(d.migrations).filter(isRecord).map((m) => ({
        cells: { name: cell(m.name), batch: cell(m.batch), status: cell(m.status) },
        facets: { status: [cell(m.status)] },
      }));
      return {
        kind,
        title: "Migrations",
        columns: [
          { key: "status", label: "Status", badge: true },
          { key: "name", label: "Migration", mono: true },
          { key: "batch", label: "Batch", numeric: true },
        ],
        rows,
        filters: [{ key: "status", label: "Status", options: ["Ran", "Pending"] }],
        summary: `${cell(d.ran)} ran · ${cell(d.pending)} pending`,
      };
    }
    case "log": {
      const rows: Row[] = list(d.groups).filter(isRecord).map((g) => {
        const exception = isRecord(g.exception) ? g.exception : undefined;
        const message = exception ? `${cell(exception.class)}: ${cell(exception.message)}` : cell(g.message);
        const stack = list(g.stack).map(cell);
        const location = exception ? cell(exception.location) : "";
        return {
          cells: { level: cell(g.level).toLowerCase(), message, count: cell(g.count), last_seen: cell(g.last_seen) },
          facets: { level: [cell(g.level).toLowerCase()] },
          detail: [location, ...stack].filter(Boolean).join("\n") || undefined,
        };
      });
      const levels = distinct(rows, "level").sort((a, b) => LOG_ORDER.indexOf(a) - LOG_ORDER.indexOf(b));
      return {
        kind,
        title: `Log ${cell(d.file)}`.trim(),
        columns: [
          { key: "level", label: "Level", badge: true },
          { key: "message", label: "Message" },
          { key: "count", label: "Count", numeric: true },
          { key: "last_seen", label: "Last seen", mono: true },
        ],
        rows,
        filters: [{ key: "level", label: "Level", options: levels }],
        summary: `${cell(d.entries_read)} entries`,
      };
    }
    case "services": {
      const rows: Row[] = list(d.services).filter(isRecord).map((s) => ({
        cells: { name: cell(s.name), status: cell(s.status), image: cell(s.image), ports: cell(s.host_ports ?? s.exposed_ports), url: cell(s.url) },
        facets: { status: [cell(s.status)] },
        url: safeUrl(s.url) ?? undefined,
      }));
      return {
        kind,
        title: `Services ${cell(d.project)}`.trim(),
        columns: [
          { key: "status", label: "Status", badge: true },
          { key: "name", label: "Service", mono: true },
          { key: "image", label: "Image", mono: true },
          { key: "ports", label: "Ports", mono: true },
          { key: "url", label: "URL", mono: true },
        ],
        rows,
        filters: [{ key: "status", label: "Status", options: distinct(rows, "status") }],
      };
    }
    case "snapshots": {
      const rows: Row[] = list(d.snapshots).filter(isRecord).map((s) => ({
        cells: { name: cell(s.name), created: cell(s.created) },
        facets: {},
      }));
      return {
        kind,
        title: "Snapshots",
        columns: [
          { key: "name", label: "Snapshot", mono: true },
          { key: "created", label: "Created", mono: true },
        ],
        rows,
        filters: [],
      };
    }
    case "failed_jobs": {
      const jobs = list(d.jobs).filter(isRecord);
      const rows: Row[] = jobs.map((j) => ({
        cells: {
          id: cell(j.id ?? j.uuid),
          queue: cell(j.queue),
          job: cell(j.class ?? j.name ?? j.displayName),
          connection: cell(j.connection),
          failed_at: cell(j.failed_at ?? j.failedAt),
        },
        facets: { queue: [cell(j.queue)] },
        detail: str(j.exception),
      }));
      return {
        kind,
        title: "Failed jobs",
        columns: [
          { key: "id", label: "ID", mono: true },
          { key: "job", label: "Job", mono: true },
          { key: "queue", label: "Queue", mono: true },
          { key: "connection", label: "Connection" },
          { key: "failed_at", label: "Failed at", mono: true },
        ],
        rows,
        filters: [{ key: "queue", label: "Queue", options: distinct(rows, "queue") }],
      };
    }
    default:
      return null;
  }
}

/** Rows matching the search text (any cell or the detail) and every chosen filter value. */
export function filterRows(rows: Row[], query: string, chosen: Record<string, string>): Row[] {
  const q = query.trim().toLowerCase();
  return rows.filter((row) => {
    for (const [key, value] of Object.entries(chosen)) {
      if (value && !(row.facets[key] ?? []).some((v) => v.toLowerCase() === value.toLowerCase())) return false;
    }
    if (!q) return true;
    return Object.values(row.cells).some((v) => v.toLowerCase().includes(q)) || (row.detail ?? "").toLowerCase().includes(q);
  });
}
