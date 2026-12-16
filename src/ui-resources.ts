import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { UiView } from "./ui-contract.js";

export { UI_CALLABLE_TOOLS, UI_DATA_KEY, UI_VIEWS, type UiView } from "./ui-contract.js";

/** The built HTML of a view (dist/ui/<view>.html). */
export function readUiHtml(dir: string, view: UiView): string {
  return readFileSync(join(dir, `${view}.html`), "utf8");
}
