import { maskString } from "./secret-mask.js";

/** Laravel (Monolog) log levels, from least to most severe. */
export const LOG_LEVELS = ["debug", "info", "notice", "warning", "error", "critical", "alert", "emergency"] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

export interface LogEntry {
  time: string;
  env: string;
  level: string;
  message: string;
  exception?: { class: string; message: string; location?: string };
  stack: string[];
}

export interface LogGroup {
  level: string;
  message: string;
  exception?: { class: string; message: string; location?: string };
  count: number;
  first_seen: string;
  last_seen: string;
  env: string;
  stack: string[];
}

const HEADER = /^\[(\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:[+-]\d{2}:?\d{2}|Z)?)\] ([\w.-]+)\.([A-Za-z]+): ?(.*)$/;
/** `[object] (RuntimeException(code: 0): boom at /var/www/html/x.php:12)` in the context of a log line. */
const EXCEPTION = /\[object\] \(([\w\\]{1,300})\(code: [^)]{0,40}\): ([^\n]{0,4000}?) at ([^\n]{1,1000}?:\d+)\)/;
/** Regexes only see this much of an entry, so a huge entry cannot stall the server. */
const MAX_SCAN = 20_000;
const FRAME = /^#\d+ /;
export const MAX_FRAMES = 15;

/** The exception context is JSON, so its text arrives JSON-escaped. */
function unescapeJson(text: string): string {
  return text.replace(/\\(["\\/])/g, "$1");
}

/**
 * Split a Laravel log into entries. Lines before the first entry header (a
 * cut-off start) are dropped; continuation lines belong to the entry above.
 */
export function parseLaravelLog(text: string): LogEntry[] {
  const entries: LogEntry[] = [];
  let current: (LogEntry & { rest: string[] }) | undefined;
  const finish = () => {
    if (!current) return;
    const { rest, ...entry } = current;
    const full = [entry.message, ...rest].join("\n").slice(0, MAX_SCAN);
    const exception = EXCEPTION.exec(full);
    if (exception) {
      const message = maskString(unescapeJson(exception[2].trim()));
      entry.exception = { class: unescapeJson(exception[1]), message, location: unescapeJson(exception[3]) };
      // The message itself repeats the exception text followed by its JSON context.
      const context = entry.message.indexOf('{"exception":');
      entry.message = (context >= 0 ? entry.message.slice(0, context) : entry.message).trim() || message;
    }
    entry.stack = rest
      .filter((line) => FRAME.test(line))
      .slice(0, MAX_FRAMES)
      .map(unescapeJson);
    entries.push(entry);
  };

  for (const line of text.split(/\r?\n/)) {
    const header = HEADER.exec(line);
    if (header) {
      finish();
      const message = maskString(header[4].slice(0, MAX_SCAN));
      current = { time: header[1], env: header[2], level: header[3].toLowerCase(), message, stack: [], rest: [] };
    } else if (current) {
      current.rest.push(line);
    }
  }
  finish();
  return entries;
}

function rank(level: string): number {
  const index = LOG_LEVELS.indexOf(level as LogLevel);
  return index < 0 ? 0 : index;
}

/**
 * Group entries with the same level and exception (or message), newest group
 * first. `level` keeps only entries at or above it.
 */
export function groupEntries(entries: LogEntry[], options: { level?: LogLevel; limit?: number } = {}): LogGroup[] {
  const groups = new Map<string, LogGroup>();
  for (const entry of entries) {
    if (options.level && rank(entry.level) < rank(options.level)) continue;
    const key = entry.exception
      ? `${entry.level}|${entry.exception.class}|${entry.exception.message}`
      : `${entry.level}|${entry.message}`;
    const group = groups.get(key);
    if (group) {
      group.count++;
      group.last_seen = entry.time;
      group.env = entry.env;
      if (entry.stack.length) group.stack = entry.stack;
    } else {
      groups.set(key, {
        level: entry.level,
        message: entry.message,
        exception: entry.exception,
        count: 1,
        first_seen: entry.time,
        last_seen: entry.time,
        env: entry.env,
        stack: entry.stack,
      });
    }
  }
  return [...groups.values()]
    .sort((a, b) => (a.last_seen < b.last_seen ? 1 : a.last_seen > b.last_seen ? -1 : 0))
    .slice(0, options.limit ?? 20);
}
