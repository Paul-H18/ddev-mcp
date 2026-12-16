// Builds the MCP Apps views: src/ui/<view>.ts + styles.css -> dist/ui/<view>.html.
// Each file is self-contained (CSS, JS and SVG inline), so no CSP exceptions are needed.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = process.argv[2] ? join(process.cwd(), process.argv[2]) : join(root, "dist", "ui");
const views = ["status", "event", "table"];
const css = readFileSync(join(root, "src", "ui", "shared", "styles.css"), "utf8");

mkdirSync(out, { recursive: true });
for (const view of views) {
  const result = await build({
    entryPoints: [join(root, "src", "ui", `${view}.ts`)],
    bundle: true,
    format: "iife",
    platform: "browser",
    target: "es2020",
    minify: true,
    legalComments: "none",
    write: false,
    logLevel: "warning",
  });
  // A literal "</script" inside the bundle would end the inline script early.
  const js = result.outputFiles[0].text.replace(/<\/script/gi, "<\\/script");
  const html =
    `<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n` +
    `<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>ddev-mcp ${view}</title>\n` +
    `<style>\n${css}</style>\n</head>\n<body>\n<div id="app"></div>\n<script>${js}</script>\n</body>\n</html>\n`;
  writeFileSync(join(out, `${view}.html`), html);
  console.error(`ui: ${view}.html ${(html.length / 1024).toFixed(0)} KiB`);
}
