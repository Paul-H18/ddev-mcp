import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";

/** Entry of web_extra_daemons: a process DDEV keeps running in the web container. */
export interface ExtraDaemon {
  name: string;
  command: string;
  directory: string;
}

/** Entry of web_extra_exposed_ports: a container port the DDEV router serves. */
export interface ExposedPort {
  name?: string;
  containerPort: number;
  httpPort?: number;
  httpsPort?: number;
}

export interface DdevWebExtras {
  daemons: ExtraDaemon[];
  ports: ExposedPort[];
}

function list(value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is Record<string, unknown> => item !== null && typeof item === "object");
}

const text = (value: unknown): string | undefined => (typeof value === "string" && value !== "" ? value : undefined);
const port = (value: unknown): number | undefined => (Number.isInteger(Number(value)) && Number(value) > 0 ? Number(value) : undefined);

/** Daemons and ports in one DDEV config file; incomplete entries are dropped. */
export function parseWebExtras(yaml: string): DdevWebExtras & { override: boolean } {
  let data: Record<string, unknown> = {};
  try {
    const parsed: unknown = parse(yaml, { logLevel: "silent" });
    if (parsed !== null && typeof parsed === "object") data = parsed as Record<string, unknown>;
  } catch {
    // DDEV itself will complain about a broken config.
  }
  return {
    override: data.override_config === true,
    daemons: list(data.web_extra_daemons).flatMap((d) => {
      const [name, command, directory] = [text(d.name), text(d.command), text(d.directory)];
      return name && command && directory ? [{ name, command, directory }] : [];
    }),
    ports: list(data.web_extra_exposed_ports).flatMap((p) => {
      const containerPort = port(p.container_port);
      return containerPort ? [{ name: text(p.name), containerPort, httpPort: port(p.http_port), httpsPort: port(p.https_port) }] : [];
    }),
  };
}

/**
 * Extra daemons and ports of a project from .ddev/config.yaml and
 * config.*.yaml, merged as DDEV does: files in name order, lists appended,
 * or replaced by a file with `override_config: true`.
 */
export function readWebExtras(projectDir: string): DdevWebExtras {
  const dir = join(projectDir, ".ddev");
  const merged: DdevWebExtras = { daemons: [], ports: [] };
  let files: string[] = [];
  try {
    files = readdirSync(dir)
      .filter((file) => /^config\.[^/]+\.ya?ml$/.test(file))
      .sort();
  } catch {
    return merged;
  }
  for (const file of ["config.yaml", ...files]) {
    let source: string;
    try {
      source = readFileSync(join(dir, file), "utf8");
    } catch {
      continue;
    }
    const { override, daemons, ports } = parseWebExtras(source);
    merged.daemons = override && daemons.length > 0 ? daemons : [...merged.daemons, ...daemons];
    merged.ports = override && ports.length > 0 ? ports : [...merged.ports, ...ports];
  }
  return merged;
}
