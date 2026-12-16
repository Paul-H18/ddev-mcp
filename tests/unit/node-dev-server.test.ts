import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { installFakeDdev, type FakeDdev } from "./helpers/fake-ddev.js";
import { connect } from "./helpers/client.js";
import { makeDdevProject, makeNodeApp, writeFiles } from "./helpers/node-fixture.js";
import { detectNodeApps, selectNodeApp } from "../../src/node-service.js";
import { PORT_SCRIPT, START_SCRIPT, STATUS_SCRIPT, STOP_SCRIPT, blockPort, devCommand, findDaemon, planDevServer, portOption, portUrl, proposeConfig } from "../../src/node-dev-server.js";
import type { DDEVProject } from "../../src/project-service.js";

const extras = (daemon: { name: string; command: string; directory?: string } | null, port?: [string, number, number, number]) =>
  (daemon ? `web_extra_daemons:\n  - name: ${daemon.name}\n    command: ${JSON.stringify(daemon.command)}\n    directory: ${daemon.directory ?? "/var/www/html"}\n` : "") +
  (port ? `web_extra_exposed_ports:\n  - name: ${port[0]}\n    container_port: ${port[1]}\n    http_port: ${port[2]}\n    https_port: ${port[3]}\n` : "");

describe("planning", () => {
  let base: string;
  let n = 0;
  beforeAll(() => {
    base = realpathSync(mkdtempSync(join(tmpdir(), "ddev-mcp-dev-")));
  });
  afterAll(() => rmSync(base, { recursive: true, force: true }));

  const make = (options: Parameters<typeof makeNodeApp>[1], config = "", dir = ".") => {
    const root = makeDdevProject(join(base, `p${n++}`), `name: x\n${config}`);
    makeNodeApp(join(root, dir), options);
    return selectNodeApp(detectNodeApps(root), dir);
  };
  const command = (options: Parameters<typeof makeNodeApp>[1], port?: number) => {
    const app = make(options);
    return devCommand(app, planDevServer(app, { port })).join(" ");
  };

  test.each([
    ["next", "next dev", "npm run dev -- -H 0.0.0.0 -p 3000"],
    ["next", "next dev -p 4000", "npm run dev -- -H 0.0.0.0"],
    ["next", "next dev -H 0.0.0.0 --port=4000", "npm run dev"],
    ["nuxt", "nuxt dev", "npm run dev -- --host 0.0.0.0 --port 3000"],
    ["vite", "vite", "npm run dev -- --host 0.0.0.0 --port 5173 --strictPort"],
    ["vite", "vite --host --port 5180 --strictPort", "npm run dev"],
    ["vite", "node server.js", "npm run dev"],
  ])("%s with '%s' starts as '%s'", (framework, dev, expected) => {
    expect(command({ framework, scripts: { dev } })).toBe(expected);
  });

  test.each([
    ["concurrently \"vite\" \"tsc -w\"", "npm run dev"],
    ["vite & node worker.js", "npm run dev"],
    ["vite 2>&1 | tee dev.log", "npm run dev"],
    ["npm run css && NODE_ENV=development vite", "npm run dev -- --host 0.0.0.0 --port 5173 --strictPort"],
    ["cross-env X='a & b' vite --open", "npm run dev -- --host 0.0.0.0 --port 5173 --strictPort"],
  ])("options only go to the dev server itself: '%s'", (dev, expected) => {
    expect(command({ framework: "vite", scripts: { dev } })).toBe(expected);
    if (expected === "npm run dev") expect(() => command({ framework: "vite", scripts: { dev } }, 4100)).toThrow(/runs several commands/);
  });

  test("port from vite.config and nuxt.config", () => {
    const vite = (source: string) => command({ framework: "vite", scripts: { dev: "vite" }, files: { "vite.config.ts": source } });
    expect(vite("export default { server: { hmr: { port: 443 }, port: 3000 } }")).toMatch(/--port 3000/);
    expect(vite("export default { server: { // port: 3000\n hmr: { port: 443 } } }")).toMatch(/--port 5173/);
    expect(command({ framework: "nuxt", scripts: { dev: "nuxt dev" }, files: { "nuxt.config.ts": "export default defineNuxtConfig({ devServer: { port: 3333 } })" } })).toMatch(/--port 3333/);
    expect(blockPort("server: { port: Number(x) }", "server")).toBeUndefined();
  });

  test("a chosen port is used unless the script fixes another one", () => {
    expect(command({ scripts: { dev: "next dev" } }, 4100)).toBe("npm run dev -- -H 0.0.0.0 -p 4100");
    expect(() => command({ scripts: { dev: "next dev -p 4000" } }, 4100)).toThrow(/sets port 4000 itself/);
  });

  test("the dev script may have another name", () => {
    expect(command({ framework: "nuxt", scripts: { develop: "nuxt dev", build: "nuxt build" } })).toMatch(/^npm run develop/);
    expect(() => command({ scripts: { build: "next build" } })).toThrow(/no dev script/);
  });

  test.each([
    ["npm run dev", true],
    ["test -d node_modules && npm run dev -- -H 0.0.0.0 -p 3000 || sleep infinity", true],
    ["bash -c 'test -d node_modules || npm install && npm run dev -- --host 0.0.0.0'", true],
    ["pnpm dev --host 0.0.0.0", true],
    ["node_modules/.bin/next dev", true],
    ["cd /var/www/html && npm run dev", true],
    ["cd other && npm run dev", false],
    ["npm run worker", false],
    ["npm install", false],
    ["php artisan horizon", false],
    ["php artisan reverb:start --port=8080", false],
  ])("daemon '%s' runs the dev server: %s", (cmd, expected) => {
    const app = make({ scripts: { dev: "next dev", worker: "node worker.js" } });
    expect(findDaemon(app, [{ name: "d", command: cmd, directory: "/var/www/html/" }]) !== undefined).toBe(expected);
  });

  test("a daemon belongs to the app in its folder", () => {
    const app = make({}, "", "frontend");
    expect(findDaemon(app, [{ name: "d", command: "npm run dev", directory: "/var/www/html" }])).toBeUndefined();
    expect(findDaemon(app, [{ name: "d", command: "cd frontend && npm run dev", directory: "/var/www/html" }])?.name).toBe("d");
    expect(findDaemon(app, [{ name: "d", command: "npm run dev", directory: "/var/www/html/frontend" }])?.name).toBe("d");
  });

  test("port: daemon command, script, exposed port of the daemon, default", () => {
    const port = (dev: string, config: string) => planDevServer(make({ scripts: { dev } }, config)).port;
    expect(port("next dev -p 4000", extras({ name: "d", command: "npm run dev -- -p 4001" }, ["d", 4002, 80, 443]))).toBe(4001);
    expect(port("next dev -p 4000", extras({ name: "d", command: "npm run dev" }, ["d", 4002, 80, 443]))).toBe(4000);
    expect(port("next dev", extras({ name: "d", command: "npm run dev" }, ["d", 4002, 80, 443]))).toBe(4002);
    expect(port("next dev", "")).toBe(3000);
    expect(portOption("tsup --port 3000x -p4")).toBeUndefined();
  });

  test("port of a daemon that names none: framework config, then the only exposed port", () => {
    const port = (config: string, files = {}) => planDevServer(make({ framework: "vite", scripts: { dev: "vite" }, files }, config)).port;
    const daemon = { name: "d", command: "npm run dev" };
    expect(port(extras(daemon), { "vite.config.ts": "export default { server: { port: 3000 } }" })).toBe(3000);
    expect(port(extras(daemon, ["frontend", 3000, 80, 443]))).toBe(3000);
    const two = `${extras(daemon, ["a", 3000, 80, 443])}  - name: b\n    container_port: 8080\n    http_port: 8079\n    https_port: 8080\n`;
    expect(port(two)).toBe(5173);
  });

  test("a daemon's script and port cannot be overridden", () => {
    const app = make({ scripts: { dev: "next dev", other: "next dev" } }, extras({ name: "d", command: "npm run dev -- -p 4001" }));
    expect(planDevServer(app, { script: "dev", port: 4001 }).port).toBe(4001);
    expect(() => planDevServer(app, { port: 4000 })).toThrow(/daemon 'd' uses port 4001/);
    expect(() => planDevServer(app, { script: "other" })).toThrow(/runs the script 'dev'/);
    const background = planDevServer(app, { script: "other", port: 4000, background: true });
    expect(background).toMatchObject({ script: "other", port: 4000 });
    expect(background.daemon).toBeUndefined();
  });

  test("the URL follows the router ports", () => {
    const project = (primary_url: string) => ({ primary_url }) as DDEVProject;
    const ports = [{ containerPort: 3000, httpPort: 80, httpsPort: 443 }, { containerPort: 5173, httpPort: 5172, httpsPort: 5173 }];
    expect(portUrl(project("https://x.ddev.site"), ports, 3000)).toBe("https://x.ddev.site");
    expect(portUrl(project("https://x.ddev.site:8443"), ports, 5173)).toBe("https://x.ddev.site:5173");
    expect(portUrl(project("http://x.ddev.site"), ports, 5173)).toBe("http://x.ddev.site:5172");
    expect(portUrl(project("https://x.ddev.site"), ports, 4000)).toBeUndefined();
    expect(portUrl(project("N/A"), ports, 3000)).toBeUndefined();
  });

  describe("config proposal", () => {
    const propose = (app: ReturnType<typeof make>, webserver = "generic") => proposeConfig(app, planDevServer(app), webserver).yaml ?? "";

    test("the main URL only without another web server in the container", () => {
      expect(propose(make({}))).toMatch(/container_port: 3000\n\s+http_port: 80\n\s+https_port: 443\n/);
      expect(propose(make({}), "nginx-fpm")).toMatch(/http_port: 2999\n\s+https_port: 3000\n/);
      expect(propose(make({}, "", "frontend"))).toMatch(/name: node-dev-frontend[\s\S]*directory: \/var\/www\/html\/frontend[\s\S]*https_port: 3000/);
    });

    test("only what is missing, and no port twice", () => {
      const withDaemon = propose(make({}, extras({ name: "d", command: "npm run dev" })));
      expect(withDaemon).not.toMatch(/web_extra_daemons/);
      const withPort = propose(make({}, extras(null, ["n", 3000, 80, 443])));
      expect(withPort).not.toMatch(/web_extra_exposed_ports/);
      expect(propose(make({}, extras(null, ["reverb", 8080, 2999, 3000])), "nginx-fpm")).toMatch(/https_port: 3010/);
      expect(propose(make({}, extras({ name: "d", command: "npm run dev" }, ["d", 3000, 80, 443])))).toBe("");
    });

    test("a second app cannot take the port of the first one's daemon", () => {
      const app = make({}, extras({ name: "d", command: "npm run dev" }, ["d", 3000, 80, 443]), "admin");
      expect(() => propose(app)).toThrow(/already belongs to the daemon 'd'/);
      expect(proposeConfig(app, planDevServer(app, { port: 3100 }), "generic").yaml).toMatch(/-p 3100[\s\S]*container_port: 3100/);
    });

    test.each(["dev", "serve"])("its own daemon for a custom server (script %s) is recognised afterwards", (script) => {
      const app = make({ scripts: { [script]: "node server.js" } });
      const yaml = proposeConfig(app, planDevServer(app, { script, port: 4000 }), "generic").yaml ?? "";
      writeFiles(app.projectRoot, { ".ddev/config.node-dev.yaml": yaml });
      const plan = planDevServer(app);
      expect(plan).toMatchObject({ script, port: 4000, daemon: { name: "node-dev" } });
      expect(proposeConfig(app, plan, "generic").yaml).toBeUndefined();
    });

    test("a script name never becomes shell code", () => {
      const app = make({ scripts: { "dev; touch x": "next dev", "dev:$(id)": "next dev" } });
      for (const script of Object.keys(app.scripts)) expect(() => proposeConfig(app, planDevServer(app, { script }), "generic")).toThrow(/needs? quoting/);
    });
  });
});

describe("tool", () => {
  let fake: FakeDdev;
  type Mcp = Awaited<ReturnType<typeof connect>>;
  let read: Mcp;
  let write: Mcp;
  const P = { project_name: "demo" };
  const FILE = () => join(fake.dir, ".ddev", "config.node-dev.yaml");
  const DAEMON = extras({ name: "next", command: "npm run dev -- -H 0.0.0.0 -p 3000" }, ["next", 3000, 80, 443]);

  beforeAll(async () => {
    fake = installFakeDdev();
    makeDdevProject(fake.dir);
    makeNodeApp(fake.dir);
    read = await connect();
    write = await connect({ allowWriteOperations: true });
  });
  afterAll(async () => {
    await read.close();
    await write.close();
    fake.cleanup();
  });
  beforeEach(() => {
    fake.reset();
    rmSync(FILE(), { force: true });
    makeDdevProject(fake.dir);
    process.env.FAKE_DDEV_DESCRIBE = JSON.stringify({ webserver_type: "generic", services: { web: { exposed_ports: "3000,8025" } } });
  });

  const answer = (...answers: { match: string; stdout?: string; stderr?: string; exit?: number }[]) => {
    process.env.FAKE_DDEV_EXEC = JSON.stringify(answers);
  };
  const work = () => fake.calls().filter((c) => c.args[0] !== "describe");
  const status = (pid: string, port: number, addresses: string, daemon?: string) => ({
    match: STATUS_SCRIPT,
    stdout: `pid=${pid}\nport=${port}\naddresses=${addresses}\n${daemon ? `daemon=${daemon}\n` : ""}`,
  });
  const json = (text: string) => JSON.parse(text) as { notes: string[] } & Record<string, unknown>;

  test("read mode: status and the config preview, nothing else", async () => {
    answer(status("", 3000, ""));
    const result = await read.call("ddev_node_dev_server", P);
    expect(json(result.text)).toMatchObject({ running: false, managed_by: "none", port: 3000 });
    expect(work()[0].skipHooks).toBe(true);
    expect((await read.call("ddev_node_dev_server", { ...P, action: "configure" })).text).toMatch(/not written/);
    fake.reset();
    for (const args of [{ action: "start" }, { action: "stop" }, { action: "restart" }, { action: "configure", write: true }]) {
      const denied = await read.call("ddev_node_dev_server", { ...P, ...args });
      expect(denied.isError).toBe(true);
      expect(denied.text).toMatch(/--allow-write/);
    }
    expect(work()).toEqual([]);
    expect(existsSync(FILE())).toBe(false);
  });

  test("status of a DDEV daemon with its URL", async () => {
    makeDdevProject(fake.dir, DAEMON);
    answer(status("", 3000, "0.0.0.0:3000", "RUNNING"));
    const result = json((await read.call("ddev_node_dev_server", P)).text);
    expect(result).toMatchObject({ running: true, managed_by: "DDEV daemon 'next'", daemon_state: "RUNNING", url: "https://current.ddev.site", notes: [] });
  });

  test.each([
    ["RUNNING without a listener", status("", 3000, "", "RUNNING"), /nothing listens/],
    ["not active yet", status("", 3000, "", "ERROR"), /in the DDEV config but not active yet/],
    ["no such process", status("", 3000, "", "(no"), /not active yet/],
    ["localhost only", status("", 3000, "127.0.0.1:3000 [::1]:3000", "RUNNING"), /only listens on localhost/],
  ])("daemon %s gets a note", async (_name, state, note) => {
    makeDdevProject(fake.dir, DAEMON);
    answer(state);
    const { notes } = json((await read.call("ddev_node_dev_server", P)).text);
    expect(notes.join("\n")).toMatch(note);
  });

  test("a main URL shared with nginx, and a port that needs a restart, get a note", async () => {
    makeDdevProject(fake.dir, DAEMON);
    process.env.FAKE_DDEV_DESCRIBE = JSON.stringify({ webserver_type: "nginx-fpm", services: { web: { exposed_ports: "80,8025" } } });
    answer(status("", 3000, "0.0.0.0:3000", "RUNNING"));
    const result = json((await read.call("ddev_node_dev_server", P)).text);
    expect(result).not.toHaveProperty("url");
    expect(result.notes.join("\n")).toMatch(/configured but not active yet[\s\S]*nginx-fpm.*either may answer/);
  });

  test("start and stop go through the daemon if there is one", async () => {
    makeDdevProject(fake.dir, DAEMON);
    answer(status("", 3000, "0.0.0.0:3000", "RUNNING"));
    expect((await write.call("ddev_node_dev_server", { ...P, action: "start" })).isError).toBe(false);
    expect((await write.call("ddev_node_dev_server", { ...P, action: "stop" })).text).toMatch(/starts the daemon again/);
    const supervisor = work().filter((c) => c.args.includes("supervisorctl"));
    expect(supervisor.map((c) => c.args.slice(-2))).toEqual([["start", "webextradaemons:next"], ["stop", "webextradaemons:next"]]);
    expect(supervisor.every((c) => !c.skipHooks)).toBe(true);
    expect(work().some((c) => c.args.includes(START_SCRIPT) || c.args.includes(STOP_SCRIPT))).toBe(false);
  });

  test("an odd daemon name never reaches supervisorctl", async () => {
    makeDdevProject(fake.dir, extras({ name: '"all; x"', command: "npm run dev" }));
    expect((await write.call("ddev_node_dev_server", { ...P, action: "stop" })).text).toMatch(/Unsupported daemon name/);
    expect(work()).toEqual([]);
  });

  test("without a daemon: a background process, the command as separate arguments", async () => {
    answer(status("42", 4100, "0.0.0.0:4100"), { match: START_SCRIPT, stdout: "outcome=started\n" });
    const result = await write.call("ddev_node_dev_server", { ...P, action: "start", port: 4100 });
    expect(json(result.text)).toMatchObject({ running: true, managed_by: "background process 42", port: 4100 });
    const start = work().find((c) => c.args.includes(START_SCRIPT));
    expect(start?.args.slice(start.args.indexOf("bash"))).toEqual([
      "bash", "-c", START_SCRIPT, "ddev-mcp", expect.stringMatching(/^\/tmp\/ddev-mcp-dev-[0-9a-f]{12}$/), "4100", "60", "dev", "npm", "run", "dev", "--", "-H", "0.0.0.0", "-p", "4100",
    ]);
  });

  describe("restart of a background process", () => {
    const running = (script = "dev", daemon?: string) => {
      const answer = status("42", 4100, "0.0.0.0:4100", daemon);
      return { ...answer, stdout: `${answer.stdout}script=${script}\n` };
    };
    const started = { match: START_SCRIPT, stdout: "outcome=started\n" };
    const restart = (args = {}) => write.call("ddev_node_dev_server", { ...P, action: "restart", ...args });
    const startArgs = () => {
      const args = work().find((c) => c.args.includes(START_SCRIPT))?.args ?? [];
      return args.slice(args.indexOf("ddev-mcp") + 2);
    };
    const stopped = () => work().some((c) => c.args.includes(STOP_SCRIPT));

    test("keeps its port and script", async () => {
      answer(running(), started);
      expect((await restart()).isError).toBe(false);
      expect(stopped()).toBe(true);
      expect(startArgs()).toEqual(["4100", "60", "dev", "npm", "run", "dev", "--", "-H", "0.0.0.0", "-p", "4100"]);
    });

    test("stays a background process while a configured daemon is not active", async () => {
      makeDdevProject(fake.dir, DAEMON);
      answer(running("dev", "ERROR"), started);
      expect((await restart()).isError).toBe(false);
      expect(startArgs()[0]).toBe("4100");
      expect(work().some((c) => c.args.includes("supervisorctl"))).toBe(false);
    });

    test("is not stopped if the new port is taken or the script is gone", async () => {
      answer(running(), { match: PORT_SCRIPT, stdout: "addresses=0.0.0.0:4200 \n" });
      expect((await restart({ port: 4200 })).text).toMatch(/Port 4200 is already in use.*not restarted/);
      answer(running("gone"));
      expect((await restart()).text).toMatch(/No script 'gone'/);
      expect(stopped()).toBe(false);
    });
  });

  test.each([
    ["port-in-use", /already in use/],
    ["exited\nError: boom", /stopped right after the start:\n\nError: boom/],
    ["not-listening\nstill compiling", /nothing listens on port 3000[\s\S]*still compiling/],
  ])("start outcome %s is an error", async (outcome, message) => {
    answer({ match: START_SCRIPT, stdout: `outcome=${outcome}\n` });
    const result = await write.call("ddev_node_dev_server", { ...P, action: "start" });
    expect(result.isError).toBe(true);
    expect(result.text).toMatch(message);
  });

  test("stop ends its own process but never one it did not start", async () => {
    answer(status("42", 3000, "0.0.0.0:3000"), { match: STOP_SCRIPT, stdout: "outcome=stopped\n" });
    expect((await write.call("ddev_node_dev_server", { ...P, action: "stop" })).isError).toBe(false);
    expect(work().filter((c) => c.args.includes(STOP_SCRIPT))).toHaveLength(1);
    fake.reset();
    answer(status("", 3000, "0.0.0.0:3000"));
    expect((await write.call("ddev_node_dev_server", { ...P, action: "stop" })).text).toMatch(/not started by this tool/);
    expect(work().some((c) => c.args.includes(STOP_SCRIPT))).toBe(false);
  });

  describe("configure", () => {
    const configure = () => write.call("ddev_node_dev_server", { ...P, action: "configure", write: true });

    test("writes its own file, is complete afterwards and keeps other apps' entries", async () => {
      expect((await configure()).text).toMatch(/^Wrote \.ddev\/config\.node-dev\.yaml/);
      expect(readFileSync(FILE(), "utf8")).toMatch(/^# Managed by ddev-mcp/);
      expect((await configure()).text).toMatch(/Nothing to do/);

      makeNodeApp(join(fake.dir, "admin"), { framework: "vite", scripts: { dev: "vite" } });
      await write.call("ddev_node_dev_server", { ...P, app_dir: "admin", action: "configure", write: true });
      rmSync(join(fake.dir, "admin"), { recursive: true });
      const yaml = readFileSync(FILE(), "utf8");
      expect(yaml).toMatch(/name: node-dev\n[\s\S]*name: node-dev-admin\n/);
      expect(yaml).toMatch(/https_port: 443[\s\S]*https_port: 5173/);
      expect(readFileSync(join(fake.dir, ".ddev", "config.yaml"), "utf8")).toBe("name: demo\ntype: generic\n");
    });

    test("never replaces a file it did not write, nor follows a link", async () => {
      writeFiles(fake.dir, { ".ddev/config.node-dev.yaml": "# mine\n" });
      expect((await configure()).text).toMatch(/was not written by this tool/);
      expect(readFileSync(FILE(), "utf8")).toBe("# mine\n");
      rmSync(FILE());
      const outside = join(fake.dir, "outside.txt");
      symlinkSync(outside, FILE());
      expect((await configure()).isError).toBe(true);
      expect(existsSync(outside)).toBe(false);
    });
  });

  test("dev_log: own log file for a background process, masked", async () => {
    answer(status("42", 3000, "0.0.0.0:3000"), { match: 'tail -n "$2"', stdout: "ready\nconnect mysql://u:geheim@db/x\n" });
    const { text } = await read.call("ddev_node_dev_log", { ...P, lines: 5 });
    expect(text).toMatch(/^Source: background process\n\nready/);
    expect(text).not.toContain("geheim");
    expect(work().at(-1)?.args.at(-1)).toBe("5");
    answer(status("", 3000, ""), { match: 'tail -n "$2"', exit: 1 });
    expect((await read.call("ddev_node_dev_log", P)).text).toMatch(/No dev server output/);
  });

  test("dev_log: the container log for a daemon", async () => {
    makeDdevProject(fake.dir, DAEMON);
    answer(status("", 3000, "0.0.0.0:3000", "RUNNING"));
    const { text } = await read.call("ddev_node_dev_log", P);
    expect(text).toMatch(/^Source: web container log.*'next'/);
    expect(work().at(-1)).toMatchObject({ args: ["logs", "-s", "web", "--tail", "5000"], skipHooks: true });
  });
});
