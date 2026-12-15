import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { LARAVEL, READ_ONLY, defineTool, laravelOf, projectNameField, textResult } from "../mcp-helpers.js";
import { parseArtisanJson, runArtisan } from "../laravel-service.js";
import { assertModelName } from "../validation.js";

const NAMESPACE = /^\s*namespace\s+([\w\\]+)\s*;/m;
const CLASS = /^\s*(?:(?:final|abstract|readonly)\s+)*class\s+(\w+)/m;

/** Class names of the PHP files below `dir` (recursively), e.g. App\Models\User. */
export function findModelClasses(dir: string): string[] {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries
    .flatMap((entry) => {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) return findModelClasses(path);
      if (!entry.isFile() || !entry.name.endsWith(".php")) return [];
      const source = readFileSync(path, "utf8");
      const cls = CLASS.exec(source)?.[1];
      if (!cls) return [];
      const ns = NAMESPACE.exec(source)?.[1];
      return [ns ? `${ns}\\${cls}` : cls];
    })
    .sort();
}

export default defineTool({
  name: "ddev_laravel_models",
  description:
    "Without model: list the Eloquent model classes in app/Models. With model: attributes, relations and observers of that model (php artisan model:show, reads the table schema).",
  inputSchema: {
    model: z.string().optional().describe("Model class, e.g. User or App\\Models\\User"),
    project_name: projectNameField,
  },
  access: "read",
  requires: LARAVEL,
  annotations: () => READ_ONLY,
  async handler({ model }, context) {
    const info = laravelOf(context);
    if (!model) {
      const models = findModelClasses(join(info.root, "app", "Models"));
      return textResult(JSON.stringify({ count: models.length, models }, null, 2));
    }
    const data = parseArtisanJson(
      await runArtisan(context.project, info, ["model:show", assertModelName(model), "--json"])
    );
    return textResult(JSON.stringify(data, null, 2));
  },
});
