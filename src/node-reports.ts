/** One finding of a linter or compiler. */
export interface Finding {
  /** Relative to the app; missing for errors that belong to no file. */
  file?: string;
  line?: number;
  column?: number;
  /** TS2322, or the ESLint rule (null for syntax errors). */
  rule: string | null;
  severity: "error" | "warning";
  message: string;
}

const MAX_MESSAGE = 600;
const short = (text: string): string => (text.length > MAX_MESSAGE ? `${text.slice(0, MAX_MESSAGE)} …` : text);

/**
 * Errors from `tsc --pretty false` (also vue-tsc): `file(line,col): error
 * TS2322: text`, or `error TS18003: text` without a file. Indented lines
 * continue the message above them.
 */
export function parseTscOutput(output: string): Finding[] {
  const findings: Finding[] = [];
  for (const line of output.split(/\r?\n/)) {
    const match = /^(?:(.+?)\((\d+),(\d+)\): )?(error|warning) (TS\d+): (.*)$/.exec(line);
    if (match) {
      findings.push({
        ...(match[1] ? { file: match[1], line: Number(match[2]), column: Number(match[3]) } : {}),
        rule: match[5],
        severity: match[4] as Finding["severity"],
        message: match[6],
      });
    } else if (/^\s+\S/.test(line) && findings.length > 0) {
      findings[findings.length - 1].message += `\n${line}`;
    }
  }
  return findings.map((finding) => ({ ...finding, message: short(finding.message) }));
}

/** The same error reported by several tsconfig files counts once. */
export function uniqueFindings(findings: Finding[]): Finding[] {
  const seen = new Set<string>();
  return findings.filter((finding) => {
    const key = JSON.stringify(finding);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

interface EslintFile {
  filePath?: unknown;
  messages?: { ruleId?: unknown; severity?: unknown; message?: unknown; line?: unknown; column?: unknown }[];
}

/** Findings from `eslint --format json`, or null if the output is not such a report. */
export function parseEslintJson(output: string, containerDir: string): Finding[] | null {
  // Configs may print text before the report, which is one line.
  const start = output.search(/^\[(?=\{"filePath"|\]\s*$)/m);
  if (start < 0) return null;
  let files: EslintFile[];
  try {
    files = JSON.parse(output.slice(start)) as EslintFile[];
  } catch {
    return null;
  }
  return files.flatMap((file) => {
    const path = String(file.filePath);
    const relative = path.startsWith(`${containerDir}/`) ? path.slice(containerDir.length + 1) : path;
    return (file.messages ?? []).map((m): Finding => ({
      file: relative,
      ...(typeof m.line === "number" ? { line: m.line } : {}),
      ...(typeof m.column === "number" ? { column: m.column } : {}),
      rule: typeof m.ruleId === "string" ? m.ruleId : null,
      severity: m.severity === 2 ? "error" : "warning",
      message: short(String(m.message)),
    }));
  });
}

/** Counts plus the first `limit` findings, errors first. */
export function summarize(findings: Finding[], limit: number) {
  const sorted = [...findings.filter((f) => f.severity === "error"), ...findings.filter((f) => f.severity === "warning")];
  return {
    errors: findings.filter((f) => f.severity === "error").length,
    warnings: findings.filter((f) => f.severity === "warning").length,
    files: new Set(findings.map((f) => f.file).filter(Boolean)).size,
    ...(sorted.length > limit ? { shown: limit } : {}),
    findings: sorted.slice(0, limit),
  };
}

/** Parse JSON with comments and trailing commas (tsconfig.json). */
export function parseJsonc(text: string): unknown {
  let out = "";
  // Skip a byte order mark.
  for (let i = text.charCodeAt(0) === 0xfeff ? 1 : 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') {
      let end = i + 1;
      while (end < text.length && text[end] !== '"') end += text[end] === "\\" ? 2 : 1;
      out += text.slice(i, end + 1);
      i = end;
    } else if (text.startsWith("//", i)) {
      const end = text.indexOf("\n", i);
      i = end < 0 ? text.length : end - 1;
    } else if (text.startsWith("/*", i)) {
      const end = text.indexOf("*/", i);
      i = end < 0 ? text.length : end + 1;
    } else if (ch === "}" || ch === "]") {
      const before = out.trimEnd();
      out = `${before.endsWith(",") ? before.slice(0, -1) : out}${ch}`;
    } else {
      out += ch;
    }
  }
  return JSON.parse(out);
}
