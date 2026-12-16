import { h, logo } from "./dom.js";
import { safeUrl } from "./model.js";
import type { ViewHost } from "./view.js";

/** Card with the ddev-mcp header ("via ddev-mcp") and an optional refresh button. */
export function card(host: ViewHost, title: string, ...body: (Node | null | false | undefined)[]): HTMLElement {
  const refresh = host.refresh;
  let button: HTMLButtonElement | null = null;
  if (refresh) {
    button = h("button", {
      attrs: { type: "button", title: host.t.refresh },
      onClick: () => {
        if (!button) return;
        button.disabled = true;
        button.textContent = host.t.refreshing;
        refresh().catch(() => {
          if (!button) return;
          button.disabled = false;
          button.textContent = host.t.refreshFailed;
        });
      },
    }, host.t.refresh);
  }
  return h(
    "section",
    { className: "card" },
    h("header", { className: "head" }, logo(), h("span", { className: "title" }, title), h("span", { className: "via" }, host.t.via), button),
    h("div", { className: "body" }, ...body)
  );
}

/** A URL as a button that asks the host to open it; non-http(s) values stay plain text. */
export function urlLink(host: ViewHost, value: string, label = value): HTMLElement {
  const url = safeUrl(value);
  if (!url) return h("span", { className: "mono" }, label);
  return h("button", { className: "link", attrs: { type: "button", title: url }, onClick: () => host.openLink(url) }, label);
}
