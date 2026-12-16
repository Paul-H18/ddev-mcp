// DOM helpers for the views. Data from DDEV and Laravel is untrusted: it only
// ever becomes text nodes or plain attribute values, never markup.

type Child = Node | string | number | null | undefined | false;

export interface Props {
  className?: string;
  /** Plain attributes; event-handler attributes (on*) are refused. */
  attrs?: Record<string, string | undefined>;
  onClick?: (event: Event) => void;
  onInput?: (event: Event) => void;
}

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (props.className) el.className = props.className;
  for (const [name, value] of Object.entries(props.attrs ?? {})) {
    if (value === undefined) continue;
    if (/^on/i.test(name)) throw new Error(`Refusing event attribute ${name}`);
    el.setAttribute(name, value);
  }
  if (props.onClick) el.addEventListener("click", props.onClick);
  if (props.onInput) {
    el.addEventListener("input", props.onInput);
    el.addEventListener("change", props.onInput);
  }
  append(el, children);
  return el;
}

export function append(parent: Node, children: Child[]): void {
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    parent.appendChild(typeof child === "string" || typeof child === "number" ? document.createTextNode(String(child)) : child);
  }
}

export function clear(el: Node): void {
  while (el.firstChild) el.removeChild(el.firstChild);
}

const SVG = "http://www.w3.org/2000/svg";

function svg(tag: string, attrs: Record<string, string>): SVGElement {
  const el = document.createElementNS(SVG, tag);
  for (const [name, value] of Object.entries(attrs)) el.setAttribute(name, value);
  return el;
}

/** The ddev-mcp mark: red rounded square with two stacked containers. Not the DDEV logo. */
export function logo(size = 20): SVGElement {
  const root = svg("svg", { width: String(size), height: String(size), viewBox: "0 0 20 20", class: "logo", "aria-hidden": "true" });
  root.appendChild(svg("rect", { width: "20", height: "20", rx: "5", fill: "var(--accent)" }));
  root.appendChild(svg("rect", { x: "5", y: "5", width: "10", height: "4", rx: "1.2", fill: "none", stroke: "#fff", "stroke-width": "1.6" }));
  root.appendChild(svg("rect", { x: "5", y: "11", width: "10", height: "4", rx: "1.2", fill: "#fff" }));
  root.appendChild(svg("circle", { cx: "13", cy: "7", r: "0.9", fill: "#fff" }));
  return root;
}

/** Small status icon for the event card. */
export function eventIcon(ok: boolean): SVGElement {
  const root = svg("svg", { width: "16", height: "16", viewBox: "0 0 16 16", "aria-hidden": "true" });
  const color = ok ? "var(--success)" : "var(--danger)";
  root.appendChild(
    svg("path", {
      d: ok ? "M3.5 8.5l3 3 6-7" : "M4.5 4.5l7 7M11.5 4.5l-7 7",
      fill: "none",
      stroke: color,
      "stroke-width": "1.8",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
    })
  );
  return root;
}
