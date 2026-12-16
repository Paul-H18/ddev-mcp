import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { UI_VIEWS, type UiView } from "./ui-contract.js";

/** The built HTML of a view (dist/ui/<view>.html). */
export function readUiHtml(dir: string, view: UiView): string {
  return readFileSync(join(dir, `${view}.html`), "utf8");
}

/** `dir` if it holds every built view, else undefined (e.g. `npm run dev`, where src/ui has only sources). */
export function builtUiDir(dir: string): string | undefined {
  return Object.keys(UI_VIEWS).every((view) => existsSync(join(dir, `${view}.html`))) ? dir : undefined;
}
