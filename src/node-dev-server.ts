import { createHash } from "node:crypto";
import { lstatSync, readFileSync, writeFileSync } from "node:fs";
import { join, posix } from "node:path";
import { stringify } from "yaml";
import { DdevCommandError, runDdevFull } from "./ddev-command.js";
import { parseWebExtras, readWebExtras, type DdevWebExtras, type ExposedPort, type ExtraDaemon } from "./ddev-config.js";
import {
  assertRunning,
  combinedOutput,
  devServerKind,
  existsInApp,
  runInNodeApp,
  scriptBody,
  scriptCommand,
  type DevServerKind,
  type NodeApp,
  type NodeRunResult,
} from "./node-service.js";
import { nuxtConfig } from "./node-routes.js";
import { resolveInsideProject } from "./project-paths.js";
import type { DDEVProject } from "./project-service.js";
import { InputError } from "./validation.js";

const DEFAULT_PORT: Record<DevServerKind, number> = { next: 3000, nuxt: 3000, vite: 5173 };
/** How long start waits for the port. */
const START_WAIT_SECONDS = 60;

// Fixed scripts for `bash -c` in the container. Everything that varies is passed
// as $1, $2, … and never becomes part of the code.

/**
 * A process is identified by PID and start time, so a reused PID is not
 * mistaken for it. The start time is field 22 of /proc/PID/stat; field 2 is the
 * process title in brackets, which may contain spaces (npm sets one).
 */
const FUNCTIONS = `
started_at() { sed "s/.*) //" "/proc/$1/stat" 2>/dev/null | cut -d" " -f20; }
read_pid() { pid=""; own_port=""; own_script=""; local since; [ -f "$base.pid" ] && read -r pid since own_port own_script < "$base.pid"; [ -n "$pid" ] && [ "$(started_at "$pid")" = "$since" ] || pid=""; }
addresses() { ss -ltnH "sport = :$1" | tr -s " " | cut -d" " -f4 | sort -u | tr "\\n" " "; }
`;

/** $1 state file prefix, $2 port (a running background process knows its own), $3 daemon name or "". */
export const STATUS_SCRIPT = `${FUNCTIONS}
base=$1; port=$2; read_pid
[ -z "$pid" ] || [ -z "$own_port" ] || port=$own_port
echo "pid=$pid"
echo "port=$port"
[ -z "$pid" ] || echo "script=$own_script"
echo "addresses=$(addresses "$port")"
[ -z "$3" ] || echo "daemon=$(supervisorctl status "webextradaemons:$3" | tr -s " " | cut -d" " -f2)"
`;

/** $1 state file prefix, $2 port, $3 seconds to wait, $4 script name (kept for a restart), rest: the command. */
export const START_SCRIPT = `${FUNCTIONS}
base=$1; port=$2; tries=$(($3 * 2)); script=$4; shift 4
read_pid
[ -z "$pid" ] || { echo "outcome=already-running"; exit 0; }
[ -z "$(addresses "$port")" ] || { echo "outcome=port-in-use"; exit 0; }
setsid "$@" > "$base.log" 2>&1 < /dev/null &
pid=$!
echo "$pid $(started_at "$pid") $port $script" > "$base.pid"
while [ "$tries" -gt 0 ]; do
  sleep 0.5; tries=$((tries - 1))
  kill -0 "$pid" 2>/dev/null || { rm -f "$base.pid"; echo "outcome=exited"; tail -n 60 "$base.log"; exit 0; }
  [ -z "$(addresses "$port")" ] || { echo "outcome=started"; exit 0; }
done
echo "outcome=not-listening"; tail -n 60 "$base.log"
`;

/** $1 port, $2 seconds to wait. */
export const WAIT_SCRIPT = `${FUNCTIONS}
tries=$(($2 * 2))
while [ "$tries" -gt 0 ]; do [ -z "$(addresses "$1")" ] || exit 0; sleep 0.5; tries=$((tries - 1)); done
`;

/** $1 port. */
export const PORT_SCRIPT = `${FUNCTIONS}
echo "addresses=$(addresses "$1")"
`;

/** $1 state file prefix. Stops the whole process group: npm, the shell and the server. */
export const STOP_SCRIPT = `${FUNCTIONS}
base=$1; read_pid
[ -n "$pid" ] || { echo "outcome=not-running"; exit 0; }
kill -TERM -- "-$pid" 2>/dev/null
for _ in 1 2 3 4 5 6 7 8 9 10; do kill -0 -- "-$pid" 2>/dev/null || break; sleep 0.5; done
kill -KILL -- "-$pid" 2>/dev/null
rm -f "$base.pid"; echo "outcome=stopped"
`;

/** $1 state file prefix, $2 lines. */
export const LOG_SCRIPT = `[ -f "$1.log" ] && tail -n "$2" "$1.log"`;

/** Prefix of the PID and log file of an app's background dev server in the container. */
export function stateFile(app: NodeApp): string {
  return `/tmp/ddev-mcp-dev-${createHash("sha256").update(app.containerDir).digest("hex").slice(0, 12)}`;
}

/** Port given as --port 3000, --port=3000 or -p 3000. */
export function portOption(command: string): number | undefined {
  const match = /(?:^|\s)(?:--port|-p)(?:=|\s+)["']?(\d{2,5})\b/.exec(command);
  return match ? Number(match[1]) : undefined;
}

/** The script that starts the dev server: the given one, else `dev`, else any that starts one. */
export function devScript(app: NodeApp, script?: string): string {
  if (script !== undefined) {
    scriptBody(app, script);
    return script;
  }
  if (Object.hasOwn(app.scripts, "dev")) return "dev";
  const found = Object.keys(app.scripts).find((name) => devServerKind(app.scripts[name]));
  if (!found) throw new InputError("package.json has no dev script. Pass script to name the one that starts the dev server.");
  return found;
}

/** Name of the daemon and port that `configure` writes for this app. */
function ownName(app: NodeApp): string {
  return app.dir === "." ? "node-dev" : `node-dev-${app.dir.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}`;
}

/** Scripts of this app that a shell command runs, e.g. "npm install && npm run dev" → dev. */
function scriptsIn(app: NodeApp, command: string): string[] {
  return [...command.matchAll(/\b(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?([\w:./@-]+)/g)].map((m) => m[1]).filter((name) => Object.hasOwn(app.scripts, name));
}

/**
 * The script with which a daemon runs the dev server. Besides known dev
 * servers that is `dev` whatever it runs (node server.js, turbo dev), and any
 * script in the daemon this tool configured.
 */
function daemonScript(app: NodeApp, daemon: ExtraDaemon): string | undefined {
  const names = scriptsIn(app, daemon.command);
  return (
    names.find((name) => devServerKind(app.scripts[name]) !== undefined) ??
    names.find((name) => name === "dev") ??
    (daemon.name === ownName(app) ? names[0] : undefined)
  );
}

/** The DDEV daemon that runs this app's dev server: right folder, and a dev server command or script. */
export function findDaemon(app: NodeApp, daemons: ExtraDaemon[]): ExtraDaemon | undefined {
  return daemons.find((daemon) => {
    const { command, directory } = daemon;
    const cd = /(?:^|[\s;&|])cd\s+["']?([^\s"';&|]+)/.exec(command)?.[1];
    const dir = posix.resolve("/", directory, cd ?? ".");
    if (dir !== app.containerDir) return false;
    return devServerKind(command) !== undefined || daemonScript(app, daemon) !== undefined;
  });
}

export interface DevServerPlan {
  script: string;
  kind?: DevServerKind;
  port: number;
  daemon?: ExtraDaemon;
  extras: DdevWebExtras;
}

/**
 * `port` directly in the `key: { … }` block of a config file. Read as text, so
 * a computed port is missed; nested blocks (server.hmr.port) do not count.
 */
export function blockPort(source: string, key: string): number | undefined {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/.*$/gm, "$1");
  const start = new RegExp(`\\b${key}\\s*:\\s*\\{`).exec(code);
  if (!start) return undefined;
  let depth = 1;
  let own = "";
  for (let i = start.index + start[0].length; i < code.length && depth > 0; i++) {
    if (code[i] === "{") depth++;
    else if (code[i] === "}") depth--;
    else if (depth === 1) own += code[i];
  }
  const match = /(?:^|[\s,])port\s*:\s*(\d{2,5})(?=\s*(?:,|$))/.exec(own);
  return match ? Number(match[1]) : undefined;
}

/** Port set in vite.config (server.port) or nuxt.config (devServer.port). Next.js has no such option. */
function configPort(app: NodeApp, kind: DevServerKind | undefined): number | undefined {
  if (kind === "nuxt") return blockPort(nuxtConfig(app), "devServer");
  if (kind !== "vite") return undefined;
  const file = ["js", "mjs", "ts", "cjs", "mts", "cts"].map((ext) => `vite.config.${ext}`).find((name) => existsInApp(app, name));
  return file ? blockPort(readFileSync(join(app.root, file), "utf8"), "server") : undefined;
}

const defaultPort = (kind: DevServerKind | undefined): number => (kind ? DEFAULT_PORT[kind] : 3000);

/**
 * Port of a daemon that names none: the default, unless the config exposes
 * exactly one other port that belongs to no other daemon.
 */
function exposedPort(daemon: ExtraDaemon, extras: DdevWebExtras, fallback: number): number {
  const others = new Set(extras.daemons.filter((d) => d !== daemon).map((d) => d.name));
  const ports = [...new Set(extras.ports.filter((p) => !p.name || !others.has(p.name)).map((p) => p.containerPort))];
  return ports.length === 1 ? ports[0] : fallback;
}

export interface DevServerOptions {
  script?: string;
  port?: number;
  /** Plan a background process even if the DDEV config has a daemon. */
  background?: boolean;
}

/** What the app's dev server is and where it should listen, from package.json, its config and the DDEV config. */
export function planDevServer(app: NodeApp, options: DevServerOptions = {}): DevServerPlan {
  const extras = readWebExtras(app.projectRoot);
  const daemon = options.background ? undefined : findDaemon(app, extras.daemons);
  if (!daemon) {
    const script = devScript(app, options.script);
    const body = app.scripts[script];
    const kind = devServerKind(body);
    return { script, kind, port: options.port ?? portOption(body) ?? configPort(app, kind) ?? defaultPort(kind), extras };
  }

  // The daemon's command decides; another script or port could not take effect.
  const ofDaemon = daemonScript(app, daemon);
  if (options.script !== undefined && devScript(app, options.script) !== ofDaemon) {
    throw new InputError(
      `The DDEV daemon '${daemon.name}' runs ${ofDaemon ? `the script '${ofDaemon}'` : `'${daemon.command}'`}, so script '${options.script}' cannot be used. Change the daemon in the DDEV config instead.`
    );
  }
  const body = ofDaemon ? app.scripts[ofDaemon] : "";
  const kind = devServerKind(body) ?? devServerKind(daemon.command);
  const named = extras.ports.find((p) => p.name === daemon.name)?.containerPort;
  const known = portOption(daemon.command) ?? portOption(body) ?? named ?? configPort(app, kind);
  if (options.port !== undefined && known !== undefined && options.port !== known) {
    throw new InputError(
      `The DDEV daemon '${daemon.name}' uses port ${known}, so port ${options.port} cannot be used. Change the daemon in the DDEV config instead.`
    );
  }
  const port = known ?? options.port ?? exposedPort(daemon, extras, defaultPort(kind));
  return { script: ofDaemon ?? "dev", kind, port, daemon, extras };
}

/**
 * Does the script end with the dev server's own command? Only then do appended
 * options reach it, and not concurrently, tee or a second command.
 */
function takesOptions(body: string): boolean {
  const last = body
    .replace(/"[^"]*"|'[^']*'/g, "_")
    .split(/&&|\|\||[;|]|(?<!>)&/)
    .at(-1);
  return last !== undefined && devServerKind(last) !== undefined && !/(?:^|\s|\/)(?:concurrently|npm-run-all|run-p|run-s|turbo)\s/.test(last);
}

/**
 * The command that starts the dev server for access from outside the container.
 * Host and port are only added if the script does not set them itself.
 */
export function devCommand(app: NodeApp, plan: DevServerPlan): string[] {
  const body = app.scripts[plan.script] ?? "";
  const ownPort = portOption(body);
  if (ownPort !== undefined && ownPort !== plan.port) {
    throw new InputError(`The script '${plan.script}' sets port ${ownPort} itself, so port ${plan.port} cannot be used.`);
  }
  if (plan.kind && !takesOptions(body)) {
    const port = ownPort ?? configPort(app, plan.kind) ?? defaultPort(plan.kind);
    if (port !== plan.port) {
      throw new InputError(
        `The script '${plan.script}' runs several commands, so port ${plan.port} cannot be passed to the dev server. Set it in the script or pass a script that only starts the dev server.`
      );
    }
    return scriptCommand(app, plan.script);
  }
  const args: string[] = [];
  const hostFlag = plan.kind === "next" ? "-H" : "--host";
  if (plan.kind && !/(?:^|\s)(?:--host(?:name)?|-H)(?=[\s=]|$)/.test(body)) args.push(hostFlag, "0.0.0.0");
  if (plan.kind && ownPort === undefined) args.push(plan.kind === "next" ? "-p" : "--port", String(plan.port));
  if (plan.kind === "vite" && !body.includes("--strictPort")) args.push("--strictPort");
  return scriptCommand(app, plan.script, args);
}

/** URL of a container port through the DDEV router, if the config exposes it. */
export function portUrl(project: DDEVProject, ports: ExposedPort[], port: number): string | undefined {
  const exposed = ports.find((p) => p.containerPort === port);
  if (!exposed) return undefined;
  let base: URL;
  try {
    base = new URL(project.primary_url);
  } catch {
    return undefined;
  }
  const https = base.protocol === "https:";
  const routerPort = https ? exposed.httpsPort : exposed.httpPort;
  if (!routerPort) return undefined;
  const standard = routerPort === (https ? 443 : 80);
  return `${base.protocol}//${base.hostname}${standard ? "" : `:${routerPort}`}`;
}

/** True once the running container publishes the port; a config change needs a restart first. */
function portActive(project: DDEVProject, port: number): boolean {
  const services = project.services as { web?: { exposed_ports?: unknown } } | undefined;
  const active = services?.web?.exposed_ports;
  return typeof active !== "string" || active.split(",").includes(String(port));
}

const isLoopback = (address: string): boolean => /^(?:127\.|\[::1\]|\[::ffff:127\.)/.test(address);

export interface DevServerStatus {
  app_dir: string;
  running: boolean;
  managed_by: string;
  daemon_state?: string;
  port: number;
  listening_on: string[];
  url?: string;
  notes: string[];
}

function field(output: string, name: string): string {
  return new RegExp(`^${name}=(.*)$`, "m").exec(output)?.[1].trim() ?? "";
}

function bash(app: NodeApp, script: string, args: string[], options: { write?: boolean; timeoutSeconds?: number } = {}): Promise<NodeRunResult> {
  return runInNodeApp(app, ["bash", "-c", script, "ddev-mcp", ...args], { ...options, checked: true });
}

/** DDEV does not restrict daemon names much; only plain ones are passed on to supervisorctl. */
function supervisorName(daemon: ExtraDaemon): string {
  if (!/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(daemon.name)) throw new InputError(`Unsupported daemon name '${daemon.name}'`);
  return daemon.name;
}

async function readStatus(app: NodeApp, plan: DevServerPlan, project: DDEVProject) {
  const { daemon, extras } = plan;
  const result = await bash(app, STATUS_SCRIPT, [stateFile(app), String(plan.port), daemon ? supervisorName(daemon) : ""]);
  if (!result.stdout.includes("pid=")) throw new DdevCommandError(`Could not read the dev server status: ${combinedOutput(result)}`);
  const pid = field(result.stdout, "pid");
  const port = Number(field(result.stdout, "port")) || plan.port;
  const daemonState = field(result.stdout, "daemon");
  const addresses = field(result.stdout, "addresses").split(" ").filter(Boolean);
  const listening = addresses.length > 0;
  // supervisorctl answers "ERROR (no such process)" until the project was restarted.
  const inactive = daemonState === "ERROR" || (daemonState !== "" && !/^[A-Z]+$/.test(daemonState));
  const url = portUrl(project, extras.ports, port);
  const active = portActive(project, port);

  const notes: string[] = [];
  let managedBy = "none";
  if (pid) managedBy = `background process ${pid}`;
  else if (daemon) managedBy = `DDEV daemon '${daemon.name}'`;
  else if (listening) managedBy = "a process not started by this tool";

  if (daemon && !pid && inactive) {
    notes.push(`The daemon '${daemon.name}' is in the DDEV config but not active yet. Restart the project (ddev_restart_project).`);
  } else if (daemon && !pid && daemonState === "RUNNING" && !listening) {
    notes.push(
      "The daemon runs, but nothing listens on the port. It may still be starting, or wait because node_modules is missing. See ddev_node_dev_log."
    );
  }
  if (listening && addresses.every(isLoopback)) {
    notes.push("The server only listens on localhost inside the container, so the DDEV URL cannot reach it. Start it with host 0.0.0.0.");
  }
  if (!url) {
    notes.push(`Port ${port} is not in web_extra_exposed_ports, so there is no DDEV URL for it. Use action configure for a suggestion.`);
  } else if (!active) {
    notes.push(`Port ${port} is configured but not active yet. Restart the project (ddev_restart_project).`);
  }
  if (url && !new URL(url).port && project.webserver_type !== "generic") {
    notes.push(
      `The URL is shared with the project's web server (${String(project.webserver_type)}), and either may answer. Set webserver_type: generic if the project needs no PHP, or give the dev server another https_port.`
    );
  }
  const status: DevServerStatus = {
    app_dir: app.dir,
    running: listening,
    managed_by: managedBy,
    ...(daemon && daemonState && !inactive ? { daemon_state: daemonState } : {}),
    port,
    listening_on: addresses,
    ...(url && active ? { url } : {}),
    notes,
  };
  return { status, pid, script: field(result.stdout, "script") };
}

export async function devServerStatus(app: NodeApp, plan: DevServerPlan): Promise<DevServerStatus> {
  return (await readStatus(app, plan, await assertRunning(app))).status;
}

/** Start through the DDEV daemon if there is one, else as a background process; waits for the port. */
export async function startDevServer(app: NodeApp, plan: DevServerPlan): Promise<DevServerStatus> {
  const project = await assertRunning(app);
  if (plan.daemon) {
    await supervisor(app, "start", plan.daemon);
    await bash(app, WAIT_SCRIPT, [String(plan.port), String(START_WAIT_SECONDS)], { timeoutSeconds: START_WAIT_SECONDS + 30 });
    return (await readStatus(app, plan, project)).status;
  }
  const result = await bash(
    app,
    START_SCRIPT,
    [stateFile(app), String(plan.port), String(START_WAIT_SECONDS), plan.script, ...devCommand(app, plan)],
    { write: true, timeoutSeconds: START_WAIT_SECONDS + 30 }
  );
  const outcome = field(result.stdout, "outcome");
  const log = result.stdout.replace(/^outcome=.*\n?/m, "").trim();
  if (outcome === "port-in-use") {
    throw new InputError(`Port ${plan.port} is already in use in the container by a process this tool did not start. Pass another port.`);
  }
  if (outcome === "exited") throw new DdevCommandError(`The dev server stopped right after the start:\n\n${log}`);
  if (outcome === "not-listening") {
    throw new DdevCommandError(
      `The dev server runs, but nothing listens on port ${plan.port} after ${START_WAIT_SECONDS} s. If it uses another port, stop it and pass port. Output:\n\n${log}`
    );
  }
  if (outcome !== "started" && outcome !== "already-running") {
    throw new DdevCommandError(`Could not start the dev server: ${combinedOutput(result) || `exit status ${result.exitCode}`}`);
  }
  return (await readStatus(app, plan, project)).status;
}

async function supervisor(app: NodeApp, action: "start" | "stop", daemon: ExtraDaemon): Promise<void> {
  const result = await runInNodeApp(app, ["supervisorctl", action, `webextradaemons:${supervisorName(daemon)}`], { write: true, checked: true });
  const output = combinedOutput(result);
  if (/no such (?:process|group)/i.test(output)) {
    throw new InputError(`The daemon '${daemon.name}' is in the DDEV config but not active yet. Restart the project (ddev_restart_project).`);
  }
  if (/ERROR/.test(output) && !/already started|not running/.test(output)) throw new DdevCommandError(`supervisorctl ${action}: ${output}`);
}

/** Stop the background process if there is one, else the DDEV daemon. */
export async function stopDevServer(app: NodeApp, plan: DevServerPlan): Promise<DevServerStatus> {
  const project = await assertRunning(app);
  const before = await readStatus(app, plan, project);
  if (before.pid) await bash(app, STOP_SCRIPT, [stateFile(app)], { write: true });
  else if (plan.daemon) await supervisor(app, "stop", plan.daemon);
  else if (before.status.running) {
    throw new InputError(`The process on port ${plan.port} was not started by this tool, so it is not stopped.`);
  }
  const { status } = await readStatus(app, plan, project);
  if (plan.daemon && !before.pid) status.notes.push("DDEV starts the daemon again with the next start or restart of the project.");
  return status;
}

/**
 * Stop and start again. A background process keeps its script and port unless
 * the call names others, and stays one even if a daemon is configured by now.
 * Everything that can be checked is checked before the server is stopped.
 */
export async function restartDevServer(app: NodeApp, plan: DevServerPlan, options: DevServerOptions): Promise<DevServerStatus> {
  const before = await readStatus(app, plan, await assertRunning(app));
  if (!before.pid) {
    await stopDevServer(app, plan);
    return startDevServer(app, plan);
  }
  const running = before.script || undefined;
  const script = options.script ?? running;
  const port = options.port ?? (script === running ? before.status.port : undefined);
  const next = planDevServer(app, { script, port, background: true });
  devCommand(app, next);
  if (next.port !== before.status.port) {
    const result = await bash(app, PORT_SCRIPT, [String(next.port)]);
    if (field(result.stdout, "addresses")) {
      throw new InputError(`Port ${next.port} is already in use in the container, so the dev server was not restarted. Pass another port.`);
    }
  }
  await bash(app, STOP_SCRIPT, [stateFile(app)], { write: true });
  return startDevServer(app, next);
}

/** Output of the dev server: its own log file, or the web container's log for a DDEV daemon. */
export async function devServerLog(app: NodeApp, plan: DevServerPlan, lines: number): Promise<{ source: string; text: string }> {
  const project = await assertRunning(app);
  const { pid } = await readStatus(app, plan, project);
  if (pid || !plan.daemon) {
    const result = await bash(app, LOG_SCRIPT, [stateFile(app), String(lines)]);
    return { source: "background process", text: combinedOutput(result) };
  }
  // Supervisor sends every daemon's output to the container log.
  const { stdout, stderr } = await runDdevFull(["logs", "-s", "web", "--tail", "5000"], {
    cwd: app.projectRoot,
    skipHooks: true,
    timeoutMs: 60_000,
  });
  const all = [stdout, stderr].filter(Boolean).join("\n");
  const start = all.lastIndexOf(`spawned: '${plan.daemon.name}'`);
  return {
    source: `web container log since the last start of DDEV daemon '${plan.daemon.name}' (other daemons and the web server write there too)`,
    text: all.slice(Math.max(0, start)).split("\n").slice(-lines).join("\n").trim(),
  };
}

export const DEV_CONFIG_FILE = "config.node-dev.yaml";
const MARKER = "# Managed by ddev-mcp (ddev_node_dev_server, action configure).";

export interface ConfigProposal {
  /** Content of the file, or undefined if daemon and port are already configured. */
  yaml?: string;
}

/**
 * A DDEV config file that runs the dev server as a daemon and exposes its
 * port. Only adds what is missing. Entries this tool wrote earlier for other
 * apps of the project stay in the file.
 */
export function proposeConfig(app: NodeApp, plan: DevServerPlan, webserverType: string): ConfigProposal {
  const { extras, port } = plan;
  const name = ownName(app);
  const hasPort = extras.ports.some((p) => p.containerPort === port);
  if (plan.daemon && hasPort) return {};

  const own = ownConfig(app);
  const daemons = [...own.daemons];
  const ports = [...own.ports];
  if (!plan.daemon) {
    const other = extras.daemons.find((d) => extras.ports.some((p) => p.containerPort === port && p.name === d.name));
    if (other) throw new InputError(`Port ${port} already belongs to the daemon '${other.name}'. Pass another port.`);
    const command = devCommand(app, plan).join(" ");
    // DDEV runs the command in a shell, so names with special characters cannot go in.
    if (!/^[\w:./@ -]+$/.test(command) || !/^[\w./@-]+$/.test(app.containerDir)) {
      throw new InputError(`'${command}' in ${app.containerDir} has characters that need quoting; configure this daemon by hand.`);
    }
    daemons.push({ name, command: `if test -d node_modules; then ${command}; else sleep infinity; fi`, directory: app.containerDir });
  }
  if (!hasPort) {
    const taken = new Set(extras.ports.flatMap((p) => [p.httpPort, p.httpsPort]));
    // The main URL is only free without nginx or Apache in the container. With one, both
    // would claim port 443 and either may answer, so the app gets a port of its own.
    if (app.dir === "." && webserverType === "generic" && !taken.has(443) && !taken.has(80)) {
      ports.push({ name, containerPort: port, httpPort: 80, httpsPort: 443 });
    } else {
      let https = port;
      while (taken.has(https) || taken.has(https - 1)) https += 10;
      ports.push({ name, containerPort: port, httpPort: https - 1, httpsPort: https });
    }
  }
  const data = {
    ...(daemons.length > 0 ? { web_extra_daemons: daemons } : {}),
    ...(ports.length > 0
      ? {
          web_extra_exposed_ports: ports.map((p) => ({
            ...(p.name ? { name: p.name } : {}),
            container_port: p.containerPort,
            http_port: p.httpPort,
            https_port: p.httpsPort,
          })),
        }
      : {}),
  };
  return { yaml: `${MARKER}\n${stringify(data, { lineWidth: 0 })}` };
}

function configPath(app: NodeApp): string {
  // realpath of .ddev, so a symlinked folder cannot lead out of the project.
  return join(resolveInsideProject(app.projectRoot, ".ddev"), DEV_CONFIG_FILE);
}

/** What this tool wrote before; throws if the file exists but is someone else's. */
function ownConfig(app: NodeApp): DdevWebExtras {
  const path = configPath(app);
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat) return { daemons: [], ports: [] };
  const content = stat.isFile() ? readFileSync(path, "utf8") : "";
  if (!content.startsWith(MARKER)) {
    throw new InputError(`.ddev/${DEV_CONFIG_FILE} exists and was not written by this tool. Change it by hand or remove it first.`);
  }
  return parseWebExtras(content);
}

export function writeConfig(app: NodeApp, yaml: string): void {
  ownConfig(app);
  writeFileSync(configPath(app), yaml);
}
