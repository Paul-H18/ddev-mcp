// What a view gets from its host, independent of the MCP Apps runtime (so tests can fake it).
import type { Labels } from "./i18n.js";
import type { ToolResult } from "./model.js";

/** Search and filters of a table; kept by the host so a redraw (refresh, theme change) does not reset them. */
export interface TableState {
  query: string;
  chosen: Record<string, string>;
}

export interface ViewHost {
  tableState: TableState;
  /** Name of the tool whose result is shown, if the host said so. */
  toolName?: string;
  locale?: string;
  t: Labels;
  /** Re-run the (read-only) tool with the same arguments; undefined if not allowed. */
  refresh?: () => Promise<void>;
  /** Open an http(s) URL through the host. */
  openLink(url: string): void;
}

export type RenderView = (root: HTMLElement, result: ToolResult | undefined, host: ViewHost) => void;
