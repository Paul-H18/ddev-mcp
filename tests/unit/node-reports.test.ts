import { parseEslintJson, parseJsonc, parseTscOutput, summarize, uniqueFindings } from "../../src/node-reports.js";

describe("parseTscOutput", () => {
  test("file errors, continuation lines, global errors and noise", () => {
    const output = [
      "some plugin warning",
      "app/pages/users/[id].vue(2,7): error TS2322: Type 'string' is not assignable to type 'number'.",
      "src/a (copy).ts(10,3): error TS2345: Argument of type 'A' is not assignable to 'B'.",
      "  Property 'x' is missing in type 'A'.",
      "error TS18003: No inputs were found in config file.",
      "",
      "Found 3 errors.",
    ].join("\r\n");
    expect(parseTscOutput(output)).toEqual([
      { file: "app/pages/users/[id].vue", line: 2, column: 7, rule: "TS2322", severity: "error", message: "Type 'string' is not assignable to type 'number'." },
      {
        file: "src/a (copy).ts",
        line: 10,
        column: 3,
        rule: "TS2345",
        severity: "error",
        message: "Argument of type 'A' is not assignable to 'B'.\n  Property 'x' is missing in type 'A'.",
      },
      { rule: "TS18003", severity: "error", message: "No inputs were found in config file." },
    ]);
  });

  test("long messages are cut, duplicates dropped", () => {
    const line = `a.ts(1,1): error TS1: ${"x".repeat(5000)}`;
    const findings = parseTscOutput(`${line}\n${line}`);
    expect(findings[0].message.length).toBeLessThan(700);
    expect(uniqueFindings(findings)).toHaveLength(1);
  });
});

describe("parseEslintJson", () => {
  const report = [
    { filePath: "/var/www/html/web/src/a.ts", messages: [{ ruleId: "no-undef", severity: 2, message: "'x' is not defined.", line: 3, column: 5 }, { ruleId: null, severity: 1, message: "ignored" }] },
    { filePath: "/var/www/html/web/src/b.ts", messages: [] },
  ];

  test("relative paths, severities and text before the report", () => {
    expect(parseEslintJson(`[config] loading\n${JSON.stringify(report)}\n`, "/var/www/html/web")).toEqual([
      { file: "src/a.ts", line: 3, column: 5, rule: "no-undef", severity: "error", message: "'x' is not defined." },
      { file: "src/a.ts", rule: null, severity: "warning", message: "ignored" },
    ]);
  });

  test("an empty report is no finding, other output is no report", () => {
    expect(parseEslintJson("[]\n", "/x")).toEqual([]);
    expect(parseEslintJson("Oops! Something went wrong!", "/x")).toBeNull();
    expect(parseEslintJson('[{"filePath": broken', "/x")).toBeNull();
    expect(parseEslintJson("", "/x")).toBeNull();
  });
});

test("summarize puts errors first and says when it cuts", () => {
  const finding = (severity: "error" | "warning", file: string) => ({ file, severity, rule: "r", message: "m" });
  const findings = [finding("warning", "a"), finding("error", "b"), finding("error", "b")];
  expect(summarize(findings, 2)).toEqual({ errors: 2, warnings: 1, files: 2, shown: 2, findings: [findings[1], findings[2]] });
  expect(summarize(findings, 3)).not.toHaveProperty("shown");
});

test("parseJsonc handles comments, trailing commas and strings that look like them", () => {
  expect(
    parseJsonc(`${String.fromCharCode(0xfeff)}{
      // line
      "a": "http://x/*no*/", /* block , */
      "b": [1, 2, ],
      "c": "say \\"hi\\", // not a comment",
      "d": { "e": ",}" , },
    }`)
  ).toEqual({ a: "http://x/*no*/", b: [1, 2], c: 'say "hi", // not a comment', d: { e: ",}" } });
  expect(() => parseJsonc("{ nope }")).toThrow();
});
