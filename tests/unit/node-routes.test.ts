import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { detectNodeApps } from "../../src/node-service.js";
import { exportedMethods, fileRoutes, nuxtModules } from "../../src/node-routes.js";
import { makeNodeApp } from "./helpers/node-fixture.js";

let base: string;
let n = 0;
beforeAll(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), "ddev-mcp-routes-")));
});
afterAll(() => rmSync(base, { recursive: true, force: true }));

/** "kind path" of every route of an app with these (empty) files. */
function routes(framework: string, files: string[] | Record<string, string>) {
  const contents = Array.isArray(files) ? Object.fromEntries(files.map((f) => [f, ""])) : files;
  const [app] = detectNodeApps(makeNodeApp(join(base, `p${n++}`), { framework, files: contents }));
  return fileRoutes(app);
}
const paths = (...args: Parameters<typeof routes>) => routes(...args).map((r) => `${r.kind} ${r.path}`);

describe("Next.js", () => {
  test("App Router: groups, slots, private and intercepting folders", () => {
    expect(
      paths("next", [
        "app/page.tsx",
        "app/layout.tsx",
        "app/(shop)/cart/page.jsx",
        "app/@modal/login/page.tsx",
        "app/blog/[slug]/page.mdx",
        "app/docs/[[...path]]/page.tsx",
        "app/_lib/page.tsx",
        "app/%5Finternal/page.tsx",
        "app/feed/(..)photo/[id]/page.tsx",
        "app/feed/(...)photo/page.tsx",
        "app/blog/page.test.tsx",
      ])
    ).toEqual(["page /", "page /_internal", "page /blog/[slug]", "page /cart", "page /docs/[[...path]]", "page /login"]);
  });

  test("route handlers with their methods", () => {
    expect(routes("next", { "src/app/api/items/route.ts": "export async function GET() {}\nexport const POST = handler;\n" })).toEqual([
      { path: "/api/items", kind: "api", methods: ["GET", "POST"], file: "src/app/api/items/route.ts" },
    ]);
  });

  test("Pages Router", () => {
    expect(paths("next", ["pages/index.tsx", "pages/_app.tsx", "pages/_document.tsx", "pages/blog/index.js", "pages/blog/[id].tsx", "pages/api/hello.ts", "pages/style.css"])).toEqual([
      "page /",
      "api /api/hello",
      "page /blog",
      "page /blog/[id]",
    ]);
  });

  test("both routers; a root folder wins over src/", () => {
    expect(paths("next", ["app/page.tsx", "src/app/ignored/page.tsx", "pages/old.tsx"])).toEqual(["page /", "page /old"]);
  });

  test.each([
    ["export { GET, handler as DELETE }", ["GET", "DELETE"]],
    ["export const { GET, POST } = handlers", ["GET", "POST"]],
    ["// export function GET() {}\nfunction POST() {}", []],
    ["export function GETTER() {}", []],
  ])("methods of %j", (source, expected) => {
    expect(exportedMethods(source)).toEqual(expected);
  });
});

describe("Nuxt", () => {
  test("Nuxt 4 folders: app/pages and server", () => {
    expect(
      routes("nuxt", ["app/pages/index.vue", "app/pages/users/[id].vue", "app/pages/(admin)/stats.client.vue", "server/api/users/index.get.ts", "server/api/login.post.ts", "server/routes/sitemap.xml.ts", "server/api/any.ts", "server/api/types.d.ts"])
    ).toMatchObject([
      { path: "/", kind: "page" },
      { path: "/api/any", methods: [] },
      { path: "/api/login", methods: ["POST"] },
      { path: "/api/users", methods: ["GET"] },
      { path: "/sitemap.xml", kind: "api" },
      { path: "/stats", file: "app/pages/(admin)/stats.client.vue" },
      { path: "/users/[id]" },
    ]);
  });

  test("Nuxt 3 folders and srcDir", () => {
    expect(paths("nuxt", ["pages/about.vue"])).toEqual(["page /about"]);
    expect(paths("nuxt", { "nuxt.config.ts": "export default defineNuxtConfig({\n  srcDir: './client/',\n})", "client/pages/a.vue": "", "client/server/api/b.ts": "" })).toEqual([
      "page /a",
      "api /api/b",
    ]);
    expect(paths("nuxt", { "nuxt.config.ts": "  srcDir: '../../etc',", "pages/a.vue": "" })).toEqual(["page /a"]);
  });

  test("modules from nuxt.config", () => {
    const config = `export default defineNuxtConfig({
      modules: [
        '@nuxt/ui', // '@nuxt/commented'
        /* "x" */ ["@nuxtjs/i18n", { locales: ["de", "en"], vueI18n: "./i18n.ts" }],
        "@pinia/nuxt",
        process.env.CI ? '@nuxt/test-utils' : undefined,
        fn("not-a-module"),
      ],
      css: ['~/main.css'],
    })`;
    expect(nuxtModules(config)).toEqual(["@nuxt/ui", "@nuxtjs/i18n", "@pinia/nuxt", "@nuxt/test-utils"]);
    expect(nuxtModules("export default {}")).toEqual([]);
    expect(nuxtModules("modules: ['never closed")).toEqual(["never closed"]);
  });
});
