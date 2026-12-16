// What a view gets from its host, independent of the MCP Apps runtime (so tests can fake it).
import type { Labels } from "./i18n.js";
import type { ToolResult } from "./model.js";

export interface ViewHost {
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
