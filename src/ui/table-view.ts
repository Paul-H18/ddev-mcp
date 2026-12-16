import { clear, h } from "./shared/dom.js";
import { card, urlLink } from "./shared/frame.js";
import { word } from "./shared/i18n.js";
import { filterRows, resultText, statusTone, tableSpec, uiData, type Row, type TableSpec } from "./shared/model.js";
import type { RenderView, ViewHost } from "./shared/view.js";

function cellNode(host: ViewHost, spec: TableSpec, row: Row, key: string): HTMLTableCellElement {
  const column = spec.columns.find((c) => c.key === key);
  const value = row.cells[key] ?? "";
  const className = [column?.mono ? "mono" : "", column?.numeric ? "num" : "", "wrap"].filter(Boolean).join(" ");
  let content: Node | string = value;
  if (column?.badge && value) content = h("span", { className: `badge tone-${statusTone(value)}` }, value);
  else if (key === "url" && row.url) content = urlLink(host, row.url, value);
  const td = h("td", { className }, content);
  if (key === "message" && row.detail) {
    td.appendChild(h("details", {}, h("summary", {}, host.t.stack), h("pre", {}, row.detail)));
  } else if (row.detail && key === spec.columns[spec.columns.length - 1].key && !spec.columns.some((c) => c.key === "message")) {
    td.appendChild(h("details", {}, h("summary", {}, host.t.details), h("pre", {}, row.detail)));
  }
  return td;
}

/** "Log storage/logs/x.log" → first word translated, the rest kept. */
function translateTitle(t: ViewHost["t"], title: string): string {
  const known = Object.keys(t.words).find((k) => title === k || title.startsWith(`${k} `));
  return known ? word(t, known) + title.slice(known.length) : title;
}

/** Filterable table for routes, migrations, log, services, snapshots and failed jobs. */
export const renderTable: RenderView = (root, result, host) => {
  const t = host.t;
  if (!result) {
    root.appendChild(card(host, "ddev-mcp", h("div", { className: "empty" }, t.waiting)));
    return;
  }
  const data = uiData(result, host.toolName);
  const spec = data.ok && data.data !== undefined ? tableSpec(data.kind, data.data) : null;
  if (!spec) {
    // Error or plain text (e.g. "No snapshots."): show the text as it is.
    root.appendChild(card(host, host.toolName ?? "ddev-mcp", h("div", { className: data.ok ? "empty" : "error" }, resultText(result))));
    return;
  }

  const state = host.tableState;
  for (const [key, value] of Object.entries(state.chosen)) {
    // A chosen value can be gone after a refresh; keeping it would filter by something no select shows.
    if (!spec.filters.some((f) => f.key === key && f.options.includes(value))) delete state.chosen[key];
  }
  const tbody = h("tbody");
  const count = h("span", { className: "count" });

  const redraw = () => {
    const rows = filterRows(spec.rows, state.query, state.chosen);
    clear(tbody);
    if (rows.length === 0) {
      tbody.appendChild(h("tr", {}, h("td", { className: "empty", attrs: { colspan: String(spec.columns.length) } }, t.noRows)));
    }
    for (const row of rows) {
      tbody.appendChild(h("tr", {}, ...spec.columns.map((c) => cellNode(host, spec, row, c.key))));
    }
    count.textContent = `${rows.length} ${t.of} ${spec.rows.length}${spec.summary && spec.kind !== "routes" ? ` · ${spec.summary.split(" ").map((w) => word(t, w)).join(" ")}` : ""}`;
  };

  const search = h("input", {
    attrs: { type: "search", placeholder: t.search, "aria-label": t.search },
    onInput: (event) => {
      state.query = (event.target as HTMLInputElement).value;
      redraw();
    },
  });
  search.value = state.query;
  const selects = spec.filters
    .filter((f) => f.options.length > 0)
    .map((f) =>
      h(
        "select",
        {
          attrs: { "aria-label": word(t, f.label), "data-filter": f.key },
          onInput: (event) => {
            state.chosen[f.key] = (event.target as HTMLSelectElement).value;
            redraw();
          },
        },
        h("option", { attrs: { value: "" } }, `${word(t, f.label)}: ${t.all}`),
        ...f.options.map((o) => h("option", { attrs: { value: o, selected: state.chosen[f.key] === o ? "" : undefined } }, o))
      )
    );

  const table = h(
    "div",
    { className: "table-wrap" },
    h("table", {}, h("thead", {}, h("tr", {}, ...spec.columns.map((c) => h("th", { className: c.numeric ? "num" : "" }, word(t, c.label))))), tbody)
  );
  root.appendChild(card(host, translateTitle(t, spec.title), h("div", { className: "toolbar" }, search, ...selects, count), table));
  redraw();
};
