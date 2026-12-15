import { existsSync } from "node:fs";
import { installFakeDdev, type FakeDdev } from "./helpers/fake-ddev.js";
import { connect } from "./helpers/client.js";

// Every payload tries to create the marker file through a host shell. The fake
// ddev never runs a shell, so the marker can only appear if our code does.
let fake: FakeDdev;
let mcp: Awaited<ReturnType<typeof connect>>;

beforeAll(async () => {
  fake = installFakeDdev();
  // Write mode offers every tool and skips the read-only SQL filter, so each
  // payload reaches the process layer — that is the layer under test here.
  mcp = await connect({ allowWriteOperations: true });
});

afterAll(async () => {
  await mcp.close();
  fake.cleanup();
});

beforeEach(() => fake.reset());

afterEach(() => {
  expect(existsSync(fake.marker)).toBe(false);
});

const shellPayloads = (marker: string) => [
  `$(touch ${marker})`,
  `\`touch ${marker}\``,
  `"; touch ${marker}; "`,
  `'; touch ${marker}; '`,
  `x && touch ${marker}`,
];

describe("query", () => {
  test.each([0, 1, 2, 3, 4])("payload %i reaches mysql as one literal argument", async (i) => {
    const query = `SELECT '${shellPayloads(fake.marker)[i]}'`;
    const result = await mcp.call("ddev_db_query", { query, project_name: "demo" });

    expect(result.isError).toBe(false);
    const exec = fake.calls().find((c) => c.args[0] === "exec");
    expect(exec?.args).toEqual(["exec", "--raw", "--", "mysql", "-e", query]);
    expect(exec?.cwd).toBe(fake.dir);
  });

  test("postgres uses psql -c with the literal query", async () => {
    process.env.FAKE_DDEV_DBTYPE = "postgres";
    const query = `SELECT '$(touch ${fake.marker})'`;
    await mcp.call("ddev_db_query", { query, database: "db", project_name: "demo" });

    const exec = fake.calls().find((c) => c.args[0] === "exec");
    expect(exec?.args).toEqual(["exec", "--raw", "--", "psql", "-v", "ON_ERROR_STOP=1", "-d", "db", "-c", query]);
  });
});

describe("command", () => {
  test.each([0, 1, 2, 3, 4])("payload %i is passed to bash in the container, not on the host", async (i) => {
    const command = shellPayloads(fake.marker)[i];
    const result = await mcp.call("ddev_exec_command", { command, project_name: "demo" });

    expect(result.isError).toBe(false);
    const exec = fake.calls().find((c) => c.args[0] === "exec");
    expect(exec?.args).toEqual(["exec", "--raw", "--", "bash", "-c", command]);
  });

  test("composer arguments are split without a shell", async () => {
    const payload = `$(touch ${fake.marker})`;
    await mcp.call("ddev_composer_command", { command: `show "${payload}"`, project_name: "demo" });

    const composer = fake.calls().find((c) => c.args[0] === "composer");
    expect(composer?.args).toEqual(["composer", "show", payload, "--format=json"]);
    expect(composer?.cwd).toBe(fake.dir);
  });
});

describe("project_name", () => {
  test.each([
    "demo; touch MARKER",
    "$(touch MARKER)",
    "`touch MARKER`",
    "demo && touch MARKER",
    "../demo",
    "-j",
  ])("rejects %s before calling ddev", async (name) => {
    const projectName = name.replace("MARKER", fake.marker);
    const calls: [string, Record<string, string>][] = [
      ["ddev_project_status", {}],
      ["ddev_exec_command", { command: "ls" }],
      ["ddev_db_query", { query: "SELECT 1" }],
      ["ddev_composer_command", { command: "show" }],
    ];
    for (const [tool, args] of calls) {
      const result = await mcp.call(tool, { ...args, project_name: projectName });
      expect(result.isError).toBe(true);
      expect(result.text).toMatch(/Invalid project name/);
    }
    expect(fake.calls()).toEqual([]);
  });
});

describe("database", () => {
  test.each(["db; touch MARKER", "$(touch MARKER)", "db -e 'DROP TABLE x'", "-hevil"])(
    "rejects %s",
    async (name) => {
      const database = name.replace("MARKER", fake.marker);
      const result = await mcp.call("ddev_db_query", { query: "SELECT 1", database, project_name: "demo" });
      expect(result.isError).toBe(true);
      expect(result.text).toMatch(/Invalid database name/);
      expect(fake.calls().some((c) => c.args[0] === "exec")).toBe(false);
    }
  );
});
