import { eventIcon, h } from "./shared/dom.js";
import { card, urlLink } from "./shared/frame.js";
import { eventSummary, formatDuration, formatTime, resultText, uiData } from "./shared/model.js";
import type { RenderView } from "./shared/view.js";

/** Small card for ddev_start_project / ddev_stop_project / ddev_restart_project. */
export const renderEvent: RenderView = (root, result, host) => {
  const t = host.t;
  if (!result) {
    root.appendChild(card({ ...host, refresh: undefined }, t.project, h("div", { className: "empty" }, t.waiting)));
    return;
  }
  const e = eventSummary(uiData(result, host.toolName), resultText(result));
  const verb = e.ok ? { start: t.started, stop: t.stopped, restart: t.restarted }[e.action] : t.failedTo;
  const what = e.project ? `${t.projectWord} ${e.project} ${verb}` : `${t.projectWord} ${verb}`;
  const facts = h(
    "dl",
    { className: "facts" },
    h("dt", {}, t.time),
    h("dd", {}, formatTime(e.time, host.locale)),
    h("dt", {}, t.duration),
    h("dd", {}, formatDuration(e.durationMs)),
    h("dt", {}, t.result),
    h("dd", {}, h("span", { className: `badge tone-${e.ok ? "success" : "danger"}` }, e.ok ? t.success : t.failure)),
    e.url ? h("dt", {}, t.url) : null,
    e.url ? h("dd", {}, urlLink(host, e.url)) : null
  );
  // No buttons here: starting or stopping again is a write and never offered from the UI.
  root.appendChild(
    card(
      { ...host, refresh: undefined },
      `ddev ${e.action}`,
      h(
        "div",
        { className: "event" },
        h("div", { className: `icon tone-${e.ok ? "success" : "danger"}` }, eventIcon(e.ok)),
        h("div", {}, h("div", { className: "what" }, what), facts)
      ),
      e.error ? h("div", { className: "error" }, e.error) : null
    )
  );
};
