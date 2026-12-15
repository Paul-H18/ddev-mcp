import { readFileSync } from "node:fs";
import { join } from "node:path";

test("CLI entry point starts with a node shebang", () => {
  const source = readFileSync(join(__dirname, "../../src/index.ts"), "utf8");
  expect(source.split("\n")[0]).toBe("#!/usr/bin/env node");
});
