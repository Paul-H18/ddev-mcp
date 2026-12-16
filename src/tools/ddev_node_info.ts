import { NODE, READ_ONLY, appDirField, defineTool, nodeOf, projectNameField, textResult } from "../mcp-helpers.js";
import { existsInApp, installedVersion, type NodeApp } from "../node-service.js";
import { nextRouters, nuxtConfig, nuxtModules } from "../node-routes.js";

/** Packages worth naming besides the framework itself. */
const NOTABLE = ["next", "nuxt", "react", "vue", "vite", "typescript", "vue-tsc", "eslint", "tailwindcss", "vitest", "jest", "@playwright/test", "laravel-vite-plugin"];

function frameworkDetails(app: NodeApp): Record<string, unknown> {
  if (app.framework === "next") {
    const routers = nextRouters(app);
    const router = [routers.app && "app", routers.pages && "pages"].filter(Boolean).join(" + ");
    return { router: router || "none found" };
  }
  if (app.framework === "nuxt") return { modules: nuxtModules(nuxtConfig(app)) };
  return {};
}

export default defineTool({
  name: "ddev_node_info",
  description:
    "Overview of the project's Node frontend: framework (Next.js, Nuxt, React, Vite) with version, package manager, router or Nuxt modules, main packages, and all Node apps found in the project. Reads files only.",
  inputSchema: { app_dir: appDirField, project_name: projectNameField },
  access: "read",
  requires: NODE,
  annotations: () => READ_ONLY,
  handler({ app_dir }, context) {
    const apps = (context.node ?? []).map(({ dir, name, framework }) => ({ dir, name, framework }));
    // Several apps and none in the project root: the list is the answer.
    if (app_dir === undefined && apps.length > 1 && apps[0].dir !== ".") {
      return Promise.resolve(textResult(JSON.stringify({ note: "Several Node apps; pass app_dir for details.", apps }, null, 2)));
    }
    const app = nodeOf(context, app_dir);
    const declared = { ...app.devDependencies, ...app.dependencies };
    const info = {
      app_dir: app.dir,
      name: app.name,
      framework: app.framework,
      version: installedVersion(app, app.framework) ?? `${declared[app.framework]} (declared, not installed)`,
      package_manager: app.packageManager,
      package_manager_source: app.packageManagerSource,
      node_engine: app.nodeEngine,
      ...frameworkDetails(app),
      typescript: existsInApp(app, "tsconfig.json"),
      packages: Object.fromEntries(
        NOTABLE.filter((name) => name in declared).map((name) => [name, installedVersion(app, name) ?? `${declared[name]} (not installed)`])
      ),
      ...(apps.length > 1 ? { other_apps: apps.filter((other) => other.dir !== app.dir) } : {}),
    };
    return Promise.resolve(textResult(JSON.stringify(info, null, 2)));
  },
});
