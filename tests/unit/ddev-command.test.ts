import { parseDdevJson } from "../../src/ddev-command.js";

describe("parseDdevJson", () => {
  test("picks the line with raw, ignoring JSON log lines around it", () => {
    const output = [
      '{"level":"warning","msg":"something"}',
      '{"level":"info","msg":"done","raw":{"name":"demo"}}',
      '{"level":"warning","msg":"after"}',
    ].join("\n");
    expect(parseDdevJson(output)).toEqual({ name: "demo" });
  });

  test("ignores non-JSON lines", () => {
    expect(parseDdevJson('starting…\n{"raw":[1,2]}\n')).toEqual([1, 2]);
  });

  test("throws when no raw payload exists", () => {
    expect(() => parseDdevJson('{"level":"info","msg":"x"}')).toThrow(/Unexpected ddev output/);
  });
});
