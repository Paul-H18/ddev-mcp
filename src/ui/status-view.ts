import { h } from "./shared/dom.js";
import { card, urlLink } from "./shared/frame.js";
import { projectRows, resultText, statusTone, uiData, type ProjectRow } from "./shared/model.js";
import type { RenderView, ViewHost } from "./shared/view.js";

function projectBox(host: ViewHost, p: ProjectRow): HTMLElement {
  const tone = statusTone(p.status);
  return h(
    "div",
    { className: "project", attrs: { "data-project": p.name } },
    h(
      "div",
      { className: "row1" },
      h("span", { className: `dot tone-${tone}`, attrs: { title: p.status } }),
      h("span", { className: "name" }, p.name),
      h("span", { className: `badge tone-${tone}` }, p.status),
      h("span", { className: "meta" }, [p.type, p.location].filter(Boolean).join(" · "))
    ),
    p.urls.length > 0 && h("div", { className: "urls" }, ...p.urls.map((u) => urlLink(host, u))),
    p.services.length > 0 &&
      h(
        "div",
        { className: "services" },
        ...p.services.map((s) =>
          h(
            "span",
            { className: "service", attrs: { title: s.url ?? s.status } },
            h("span", { className: `dot tone-${statusTone(s.status)}` }),
            h("span", { className: "mono" }, s.name),
            h("span", { className: "muted" }, s.status)
          )
        )
      )
  );
}

/** Status card for ddev_project_status and ddev_list_projects. */
export const renderStatus: RenderView = (root, result, host) => {
  if (!result) {
    root.appendChild(card(host, host.t.project, h("div", { className: "empty" }, host.t.waiting)));
    return;
  }
  const data = uiData(result, host.toolName);
  const many = data.kind === "projects";
  const title = many ? host.t.projects : host.t.project;
  if (!data.ok) {
    root.appendChild(card(host, title, h("div", { className: "error" }, resultText(result))));
    return;
  }
  // Running projects first, then by name.
  const rows = projectRows(data.data).sort(
    (a, b) => Number(statusTone(b.status) === "success") - Number(statusTone(a.status) === "success") || a.name.localeCompare(b.name)
  );
  if (rows.length === 0) {
    root.appendChild(card(host, title, h("div", { className: "empty" }, many && data.data !== undefined ? host.t.noProjects : resultText(result))));
    return;
  }
  const running = rows.filter((p) => statusTone(p.status) === "success").length;
  const heading = many ? `${title} · ${running}/${rows.length} ${host.t.running}` : `${title} ${rows[0].name}`;
  root.appendChild(card(host, heading, ...rows.map((p) => projectBox(host, p))));
};
