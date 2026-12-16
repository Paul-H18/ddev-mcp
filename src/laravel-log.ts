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
/** Start of `[object] (RuntimeException(code: 0): boom at /var/www/html/x.php:12)` in the context of a log line. */
const EXCEPTION_START = /\[object\] \(([\w\\]{1,300})\(code: [^)]{0,40}\): /y;
/** The last ` at <file>:<line>)`; only run on the end of the exception text. */
const EXCEPTION_LOCATION = /^([\s\S]*) at ([^\n]{1,1000}?:\d+)\)/;
const LOCATION_SCAN = 1_200;
const CONTEXT_KEY = '"exception":"[object] (';
/** Masking only sees this much of a text, so a huge entry cannot stall the server. */
const MAX_SCAN = 20_000;
/** Longer messages (e.g. SQL errors with all bindings) are cut in the output. */
export const MAX_MESSAGE = 2_000;
const FRAME = /^#\d+ /;
export const MAX_FRAMES = 15;

/** The exception context is JSON, so its text arrives JSON-escaped. */
function unescapeJson(text: string): string {
  return text.replace(/\\(["\\/])/g, "$1");
}

function maskLong(text: string): string {
  return maskString(text.slice(0, MAX_SCAN));
}

/** Cut a (masked) message for the output. */
function shorten(text: string): string {
  return text.length > MAX_MESSAGE ? `${text.slice(0, MAX_MESSAGE)}… [truncated]` : text;
}

/** The exception in an entry's context, however long its message is. */
function findException(full: string): LogEntry["exception"] {
  const start = full.indexOf("[object] (", Math.max(full.indexOf(CONTEXT_KEY), 0));
  if (start < 0) return undefined;
  EXCEPTION_START.lastIndex = start;
  const head = EXCEPTION_START.exec(full);
  if (!head) return undefined;

  const body = full.slice(start + head[0].length);
  const end = body.search(/\n\[(?:stacktrace|previous exception)\]/);
  const text = end >= 0 ? body.slice(0, end) : body;
  const tailStart = Math.max(0, text.length - LOCATION_SCAN);
  const tail = EXCEPTION_LOCATION.exec(text.slice(tailStart));
  const message = tail ? text.slice(0, tailStart + tail[1].length) : text;
  return {
    class: unescapeJson(head[1]),
    message: maskLong(unescapeJson(message.slice(0, MAX_SCAN).trim())),
    ...(tail ? { location: unescapeJson(tail[2]) } : {}),
  };
}

/** The log message without the JSON context that repeats the exception. */
function withoutExceptionContext(header: string): string {
  const key = header.indexOf(CONTEXT_KEY);
  const context = key >= 0 ? header.lastIndexOf('{"', key) : -1;
  return context >= 0 ? header.slice(0, context) : header;
}

/**
 * Split a Laravel log into entries. Lines before the first entry header (a
 * cut-off start) are dropped; continuation lines belong to the entry above.
 */
export function parseLaravelLog(text: string): LogEntry[] {
  const entries: LogEntry[] = [];
  let current: { time: string; env: string; level: string; header: string; rest: string[] } | undefined;
  const finish = () => {
    if (!current) return;
    const { header, rest, ...meta } = current;
    const exception = findException([header, ...rest].join("\n"));
    const message = exception ? maskLong(withoutExceptionContext(header)).trim() || exception.message : maskLong(header);
    const stack = rest
      .filter((line) => FRAME.test(line))
      .slice(0, MAX_FRAMES)
      .map(unescapeJson);
    entries.push({ ...meta, message, ...(exception ? { exception } : {}), stack });
  };

  for (const line of text.split(/\r?\n/)) {
    const header = HEADER.exec(line);
    if (header) {
      finish();
      current = { time: header[1], env: header[2], level: header[3].toLowerCase(), header: header[4], rest: [] };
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
        message: shorten(entry.message),
        exception: entry.exception && { ...entry.exception, message: shorten(entry.exception.message) },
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
