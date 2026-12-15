import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { installFakeDdev, type FakeDdev } from "./helpers/fake-ddev.js";
import { connect } from "./helpers/client.js";
import { ACCESS_LEVELS, type AccessLevel } from "../../src/access-policy.js";
import type { ServerConfig } from "../../src/mcp-helpers.js";
import { DESTRUCTIVE_TOOLS, READ_TOOLS, WRITE_TOOLS } from "./helpers/tool-lists.js";
import { tools as builtInTools } from "../../src/tools/index.js";

let fake: FakeDdev;

beforeAll(() => {
  fake = installFakeDdev();
});

afterAll(() => fake.cleanup());

beforeEach(() => fake.reset());

const CONFIG: Record<AccessLevel, ServerConfig> = {
  read: {},
  write: { allowWriteOperations: true },
  destructive: { allowDestructiveOperations: true },
};

describe("tools/list per level", () => {
  const expected: Record<AccessLevel, string[]> = {
    read: READ_TOOLS,
    write: WRITE_TOOLS,
    destructive: DESTRUCTIVE_TOOLS,
  };

  test.each(ACCESS_LEVELS)("%s", async (level) => {
    const mcp = await connect(CONFIG[level]);
    const { tools } = await mcp.client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(expected[level]);
    await mcp.close();
  });
});

describe("calls per level", () => {
  // [tool, arguments, lowest level that allows the call]
  const cases: [string, Record<string, unknown>, AccessLevel][] = [
    ["ddev_project_status", {}, "read"],
    ["ddev_list_projects", {}, "read"],
    ["ddev_db_query", { query: "SELECT 1" }, "read"],
    ["ddev_db_query", { query: "INSERT INTO t VALUES (1)" }, "write"],
    ["ddev_db_query", { query: "UPDATE t SET a = 1" }, "write"],
    ["ddev_db_query", { query: "DROP TABLE t" }, "destructive"],
    ["ddev_db_query", { query: "TRUNCATE t" }, "destructive"],
    ["ddev_composer_command", { command: "show" }, "read"],
    ["ddev_composer_command", { command: "outdated --direct" }, "read"],
    ["ddev_composer_command", { command: "require foo/bar" }, "write"],
    ["ddev_composer_command", { command: "update" }, "write"],
    ["ddev_exec_command", { command: "ls" }, "write"],
    ["ddev_exec_service", { service: "db", command: "ls" }, "write"],
    ["ddev_start_project", {}, "write"],
    ["ddev_stop_project", {}, "write"],
    ["ddev_restart_project", {}, "write"],
    ["ddev_snapshot_create", {}, "write"],
    ["ddev_snapshot_list", {}, "read"],
    ["ddev_snapshot_restore", { name: "older" }, "destructive"],
    ["ddev_logs", {}, "read"],
    ["ddev_describe_services", {}, "read"],
    ["ddev_db_list_tables", {}, "read"],
    ["ddev_db_describe_table", { table: "users" }, "read"],
    ["ddev_db_list_databases", {}, "read"],
    ["ddev_xdebug", { action: "status" }, "read"],
    ["ddev_xdebug", { action: "on" }, "write"],
    ["ddev_mailpit", { action: "list" }, "read"],
    ["ddev_mailpit", { action: "latest" }, "read"],
    ["ddev_mailpit", { action: "delete_all" }, "write"],
  ];

  const rank = (level: AccessLevel) => ACCESS_LEVELS.indexOf(level);

  describe.each(ACCESS_LEVELS)("%s", (level) => {
      test.each(cases)("%s %j", async (tool, args, required) => {
        const mcp = await connect(CONFIG[level]);
        const takesProject = builtInTools.find((t) => t.name === tool)?.inputSchema.project_name !== undefined;
        const result = await mcp.call(tool, takesProject ? { ...args, project_name: "demo" } : args);
        await mcp.close();

        if (rank(level) >= rank(required)) {
          expect(result.isError).toBe(false);
        } else {
          expect(result.isError).toBe(true);
          // Rejected before any ddev call.
          expect(fake.calls()).toEqual([]);
        }
      });
  });

  test("a rejected destructive query names the flag", async () => {
    const mcp = await connect(CONFIG.write);
    const result = await mcp.call("ddev_db_query", { query: "DROP TABLE t", project_name: "demo" });
    await mcp.close();
    expect(result.text).toMatch(/--allow-destructive/);
  });

  test("a rejected composer write names the flag", async () => {
    const mcp = await connect(CONFIG.read);
    const result = await mcp.call("ddev_composer_command", { command: "require foo/bar", project_name: "demo" });
    await mcp.close();
    expect(result.text).toMatch(/composer require needs write access.*--allow-write/);
  });

  test("permanently blocked SQL stays blocked at the destructive level", async () => {
    const mcp = await connect(CONFIG.destructive);
    const result = await mcp.call("ddev_db_query", { query: "DROP DATABASE db", project_name: "demo" });
    await mcp.close();
    expect(result.isError).toBe(true);
    expect(result.text).toMatch(/permanently blocked/);
  });

  test("read mode runs SQL in a read-only session, write mode does not", async () => {
    const read = await connect(CONFIG.read);
    await read.call("ddev_db_query", { query: "SELECT 1", project_name: "demo" });
    await read.close();
    const write = await connect(CONFIG.write);
    await write.call("ddev_db_query", { query: "SELECT 1", project_name: "demo" });
    await write.close();

    const execs = fake.calls().filter((c) => c.args[0] === "exec");
    expect(execs[0].args).toContain("--init-command=SET SESSION TRANSACTION READ ONLY");
    expect(execs[1].args.join(" ")).not.toMatch(/READ ONLY/);
  });
});

describe("annotations", () => {
  test.each(ACCESS_LEVELS)("every tool declares all hints at level %s", (level) => {
    for (const tool of builtInTools) {
      const hints = tool.annotations(level);
      for (const key of ["readOnlyHint", "destructiveHint", "idempotentHint", "openWorldHint"] as const) {
        expect(typeof hints[key]).toBe("boolean");
      }
      if (hints.readOnlyHint) expect(hints.destructiveHint).toBe(false);
    }
  });

  test.each(ACCESS_LEVELS)("tools/list carries annotations matching level %s", async (level) => {
    const mcp = await connect(CONFIG[level]);
    const { tools } = await mcp.client.listTools();
    await mcp.close();

    const readOnly = Object.fromEntries(tools.map((t) => [t.name, t.annotations?.readOnlyHint]));
    expect(readOnly.ddev_project_status).toBe(true);
    expect(readOnly.ddev_list_projects).toBe(true);
    expect(readOnly.ddev_db_query).toBe(level === "read");
    expect(readOnly.ddev_composer_command).toBe(level === "read");
    if (level !== "read") expect(readOnly.ddev_exec_command).toBe(false);
  });
});

describe("project from client roots", () => {
  let base: string;
  let projectA: string;
  let projectB: string;
  let plain: string;
  const uri = (path: string) => pathToFileURL(path).href;

  beforeAll(() => {
    base = realpathSync(mkdtempSync(join(tmpdir(), "ddev-mcp-roots-")));
    projectA = join(base, "a");
    projectB = join(base, "b");
    plain = join(base, "plain");
    for (const project of [projectA, projectB]) {
      mkdirSync(join(project, ".ddev"), { recursive: true });
      mkdirSync(join(project, "src"));
      writeFileSync(join(project, ".ddev", "config.yaml"), "name: x\n");
    }
    mkdirSync(plain);
  });

  afterAll(() => rmSync(base, { recursive: true, force: true }));

  const describeCall = () => fake.calls().find((c) => c.args[0] === "describe");

  test("one DDEV project in the roots is used as the working directory", async () => {
    const mcp = await connect({}, { roots: [uri(join(projectA, "src")), uri(plain)] });
    const result = await mcp.call("ddev_project_status");
    await mcp.close();
    expect(result.isError).toBe(false);
    expect(describeCall()).toEqual({ args: ["describe", "-j"], cwd: projectA, skipHooks: true });
  });

  test("several DDEV projects in the roots need project_name", async () => {
    const mcp = await connect({}, { roots: [uri(projectA), uri(projectB)] });
    const result = await mcp.call("ddev_project_status");
    expect(result.isError).toBe(true);
    expect(result.text).toMatch(/several DDEV projects/);
    expect(fake.calls()).toEqual([]);

    const named = await mcp.call("ddev_project_status", { project_name: "demo" });
    expect(named.isError).toBe(false);
    expect(describeCall()?.args).toEqual(["describe", "-j", "demo"]);
    await mcp.close();
  });

  test("without DDEV projects in the roots the server's directory is used", async () => {
    const mcp = await connect({}, { roots: [uri(plain)] });
    await mcp.call("ddev_project_status");
    await mcp.close();
    expect(describeCall()?.cwd).toBe(realpathSync(process.cwd()));
  });

  test("a changed roots list is picked up", async () => {
    const mcp = await connect({}, { roots: [uri(projectA)] });
    await mcp.call("ddev_project_status");
    await mcp.setRoots([uri(projectB)]);
    // The notification is handled asynchronously; give it a moment.
    await new Promise((resolve) => setTimeout(resolve, 20));
    await mcp.call("ddev_project_status");
    await mcp.close();
    const cwds = fake.calls().filter((c) => c.args[0] === "describe").map((c) => c.cwd);
    expect(cwds).toEqual([projectA, projectB]);
  });

  test("single-project mode ignores the roots", async () => {
    const mcp = await connect({ defaultProjectName: "demo" }, { roots: [uri(projectA), uri(projectB)] });
    const result = await mcp.call("ddev_project_status");
    await mcp.close();
    expect(result.isError).toBe(false);
    expect(describeCall()?.args).toEqual(["describe", "-j", "demo"]);
  });
});

describe("single-project schema", () => {
  test("project_name is not offered and is rejected when sent", async () => {
    const mcp = await connect({ defaultProjectName: "demo", allowWriteOperations: true });
    const { tools } = await mcp.client.listTools();
    for (const tool of tools) {
      expect(Object.keys(tool.inputSchema.properties ?? {})).not.toContain("project_name");
    }

    const result = await mcp.call("ddev_db_query", { query: "SELECT 1", project_name: "other" });
    await mcp.close();
    expect(result.isError).toBe(true);
    expect(fake.calls()).toEqual([]);
  });

  test("multi-project mode still offers project_name", async () => {
    const mcp = await connect();
    const { tools } = await mcp.client.listTools();
    await mcp.close();
    const status = tools.find((t) => t.name === "ddev_project_status");
    expect(Object.keys(status?.inputSchema.properties ?? {})).toContain("project_name");
  });
});

describe("composer without project code in read mode", () => {
  test("read mode disables plugins and scripts, write mode does not", async () => {
    const read = await connect(CONFIG.read);
    await read.call("ddev_composer_command", { command: "show", project_name: "demo" });
    await read.close();
    const write = await connect(CONFIG.write);
    await write.call("ddev_composer_command", { command: "show", project_name: "demo" });
    await write.close();

    const composer = fake.calls().filter((c) => c.args[0] === "composer");
    expect(composer[0].args).toEqual(["composer", "--no-plugins", "--no-scripts", "show", "--format=json"]);
    expect(composer[1].args).toEqual(["composer", "show", "--format=json"]);
  });
});
