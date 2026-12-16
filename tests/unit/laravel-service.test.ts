import { parseArtisanJson, splitMarked } from "../../src/laravel-service.js";
import { truncate } from "../../src/text.js";
import { parseMigrationStatus } from "../../src/tools/ddev_laravel_migrations_status.js";
import { artisanAccess, assertArtisanAllowed } from "../../src/access-policy.js";
import { assertArtisanCommand, assertJobId, assertModelName } from "../../src/validation.js";

test("parseArtisanJson skips boot warnings before the JSON", () => {
  expect(parseArtisanJson('[{"a":1}]')).toEqual([{ a: 1 }]);
  expect(parseArtisanJson('Deprecated: x in y\n{"a":\n 1}\n')).toEqual({ a: 1 });
  expect(() => parseArtisanJson("no json")).toThrow(/did not return JSON/);
});

test("splitMarked separates printed output and result, and turns errors into exceptions", () => {
  expect(splitMarked("hello\n__DDEV_MCP_RESULT__\n42")).toEqual({ printed: "hello", result: "42" });
  expect(() => splitMarked("before\n__DDEV_MCP_ERROR__\nParseError: x")).toThrow(/ParseError: x[\s\S]*before/);
  expect(() => splitMarked("PHP Fatal error")).toThrow(/Unexpected output/);
});

test("truncate keeps the head or the tail", () => {
  expect(truncate("abcdef", 10)).toBe("abcdef");
  expect(truncate("abcdef", 3)).toBe("abc\n… [truncated 3 characters]");
  expect(truncate("abcdef", 3, "tail")).toBe("[truncated 3 characters] …\ndef");
});

test("migrate:status table is parsed", () => {
  const output = [
    " Migration name .......... Batch / Status ",
    " 0001_01_01_000000_create_users_table ........ [1] Ran ",
    " 2026_12_08_235358_create_tokens_table ....... [2] Ran ",
    " 2026_12_16_000000_create_posts_table ........ Pending ",
  ].join("\n");
  expect(parseMigrationStatus(output)).toEqual([
    { name: "0001_01_01_000000_create_users_table", batch: 1, status: "Ran" },
    { name: "2026_12_08_235358_create_tokens_table", batch: 2, status: "Ran" },
    { name: "2026_12_16_000000_create_posts_table", batch: null, status: "Pending" },
  ]);
});

describe("artisan access", () => {
  test.each([
    [["migrate:fresh", "--seed"], "destructive"],
    [["migrate:rollback"], "destructive"],
    [["migrate:rollback", "--pretend"], "write"],
    [["migrate:refresh"], "destructive"],
    [["migrate:reset"], "destructive"],
    [["db:wipe", "--force"], "destructive"],
    [["queue:flush"], "destructive"],
    [["queue:clear"], "destructive"],
    [["schema:dump", "--prune"], "destructive"],
    [["schema:dump"], "write"],
    [["migrate"], "write"],
    [["make:model", "Post"], "write"],
    [["route:list"], "write"],
  ])("%j needs %s", (args, level) => {
    expect(artisanAccess(args)).toBe(level);
  });

  test.each(["tinker", "serve", "queue:work", "queue:listen", "schedule:work", "horizon", "pail", "octane:start"])(
    "%s is refused",
    (command) => {
      expect(() => assertArtisanAllowed([command])).toThrow(/not available/);
    }
  );
});

test("validators", () => {
  expect(assertArtisanCommand("make:model")).toBe("make:model");
  expect(() => assertArtisanCommand("--env=x")).toThrow();
  expect(() => assertArtisanCommand("Make:Model")).toThrow();
  expect(assertModelName("App\\Models\\User")).toBe("App\\Models\\User");
  expect(() => assertModelName("User; ls")).toThrow();
  expect(assertJobId("all")).toBe("all");
  expect(assertJobId("5b9c6a1e-1111-2222-3333-444455556666")).toBeTruthy();
  expect(() => assertJobId("--all")).toThrow();
});
