/** UI data for a start/stop/restart event; parsed from ddev's own output. */
export interface ProjectEvent {
  [key: string]: unknown;
  kind: "event";
  action: "start" | "stop" | "restart";
  /** Project name as ddev reported it, if it did. */
  name?: string;
  /** First project URL in the output (start and restart). */
  url?: string;
}

const NAME_PATTERNS = [
  /Successfully (?:re)?started ([A-Za-z0-9][A-Za-z0-9-]*)/,
  /Project ([A-Za-z0-9][A-Za-z0-9-]*) has been stopped/,
  /Stopping ([A-Za-z0-9][A-Za-z0-9-]*)\b/,
  /Restarting ([A-Za-z0-9][A-Za-z0-9-]*)\b/,
];

// No quotes or brackets in a URL; ddev colours its output, so escape codes are removed first.
const URL_PATTERN = /https?:\/\/[^\s"'<>]+/;
// eslint-disable-next-line no-control-regex -- matching ANSI escape codes is the point
const ANSI = /\u001b\[[0-9;]*[A-Za-z]/g;

export function projectEvent(action: ProjectEvent["action"], rawOutput: string): ProjectEvent {
  const output = rawOutput.replace(ANSI, "");
  const event: ProjectEvent = { kind: "event", action };
  for (const pattern of NAME_PATTERNS) {
    const match = pattern.exec(output);
    if (match) {
      event.name = match[1];
      break;
    }
  }
  if (action !== "stop") {
    const url = URL_PATTERN.exec(output);
    if (url) event.url = url[0].replace(/[.,;:)]+$/, "");
  }
  return event;
}
