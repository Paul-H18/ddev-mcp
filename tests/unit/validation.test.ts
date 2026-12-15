import { assertDatabaseName, assertProjectName, splitArgs } from "../../src/validation.js";

describe("assertProjectName", () => {
  test.each(["demo", "Family-Planner-Laravel", "a1-b2", "x"])("accepts %s", (name) => {
    expect(assertProjectName(name)).toBe(name);
  });

  test.each(["", "-demo", "demo_x", "de mo", "demo;ls", "../x", "a".repeat(65)])("rejects %p", (name) => {
    expect(() => assertProjectName(name)).toThrow(/Invalid project name/);
  });
});

describe("assertDatabaseName", () => {
  test.each(["db", "my_db", "db-2", "_x", "a$b"])("accepts %s", (name) => {
    expect(assertDatabaseName(name)).toBe(name);
  });

  test.each(["", "-x", "db name", "db;x", "db'x", "a".repeat(65)])("rejects %p", (name) => {
    expect(() => assertDatabaseName(name)).toThrow(/Invalid database name/);
  });
});

describe("splitArgs", () => {
  test.each<[string, string[]]>([
    ["show", ["show"]],
    ["  require  foo/bar  ", ["require", "foo/bar"]],
    ['require "foo/bar:^1.0 || ^2.0"', ["require", "foo/bar:^1.0 || ^2.0"]],
    ["config 'x y' z", ["config", "x y", "z"]],
    ['a "say \\"hi\\""', ["a", 'say "hi"']],
    ["a\\ b c", ["a b", "c"]],
    ['a ""', ["a", ""]],
    ["$(touch x) `id` ; | &&", ["$(touch", "x)", "`id`", ";", "|", "&&"]],
    ['"$(touch x)"', ["$(touch x)"]],
    ["", []],
  ])("%p", (input, expected) => {
    expect(splitArgs(input)).toEqual(expected);
  });

  test.each(['"open', "'open"])("rejects unterminated quote %p", (input) => {
    expect(() => splitArgs(input)).toThrow(/Unterminated/);
  });
});
