import { runInProject, type ProjectTarget } from "./ddev-command.js";
import { assertMessageId } from "./validation.js";

// Mailpit runs inside the web container; curl talks to it there.
const API = "http://127.0.0.1:8025/api/v1";

export interface MailAddress {
  Name?: string;
  Address?: string;
}

export interface MailSummary {
  ID: string;
  Subject?: string;
  From?: MailAddress;
  To?: MailAddress[];
  Created?: string;
  Snippet?: string;
}

export interface MailMessage extends MailSummary {
  Text?: string;
  HTML?: string;
}

function curl(target: ProjectTarget, path: string, options: { method?: string; skipHooks: boolean }): Promise<string> {
  const args = ["exec", "--raw", "--", "curl", "-sS", "--fail", "--max-time", "20"];
  if (options.method) args.push("-X", options.method);
  args.push(`${API}${path}`);
  return runInProject(target, args, { timeoutMs: 60_000, skipHooks: options.skipHooks });
}

function parse<T>(output: string): T {
  try {
    return JSON.parse(output) as T;
  } catch {
    throw new Error(`Unexpected Mailpit response: ${output.slice(0, 200)}`);
  }
}

export async function listMessages(target: ProjectTarget, limit: number) {
  const output = await curl(target, `/messages?limit=${limit}`, { skipHooks: true });
  return parse<{ total?: number; messages?: MailSummary[] }>(output);
}

/** One message by ID, or the newest with "latest". */
export async function getMessage(target: ProjectTarget, id: string): Promise<MailMessage> {
  const safeId = id === "latest" ? id : assertMessageId(id);
  let output: string;
  try {
    output = await curl(target, `/message/${safeId}`, { skipHooks: true });
  } catch (error) {
    // curl --fail reports HTTP 404 as error 22.
    if (error instanceof Error && /\b404\b|\(22\)/.test(error.message)) {
      throw new Error(id === "latest" ? "The Mailpit mailbox is empty" : `No Mailpit message with ID '${id}'`);
    }
    throw error;
  }
  return parse<MailMessage>(output);
}

export async function deleteAllMessages(target: ProjectTarget): Promise<void> {
  await curl(target, "/messages", { method: "DELETE", skipHooks: false });
}

const URL_PATTERN = /https?:\/\/[^\s"'<>()]+/g;

function decodeEntities(text: string): string {
  return text.replace(/&amp;/g, "&").replace(/&#x3D;|&#61;/g, "=").replace(/&quot;/g, '"');
}

/** Links from the text and HTML body, without duplicates, in order of appearance. */
export function extractLinks(message: Pick<MailMessage, "Text" | "HTML">): string[] {
  const links = new Set<string>();
  const html = message.HTML ?? "";
  for (const match of html.matchAll(/href\s*=\s*["']([^"']+)["']/gi)) {
    const href = decodeEntities(match[1]);
    if (/^https?:\/\//i.test(href)) links.add(href);
  }
  for (const match of (message.Text ?? "").matchAll(URL_PATTERN)) {
    links.add(match[0].replace(/[.,;:!?]+$/, ""));
  }
  return [...links];
}

function formatAddress(address?: MailAddress): string {
  if (!address?.Address) return "";
  return address.Name ? `${address.Name} <${address.Address}>` : address.Address;
}

export function summarizeMessage(message: MailMessage) {
  return {
    id: message.ID,
    subject: message.Subject ?? "",
    from: formatAddress(message.From),
    to: (message.To ?? []).map(formatAddress),
    date: message.Created,
    text: message.Text ?? "",
    links: extractLinks(message),
  };
}

export function summarizeListEntry(message: MailSummary) {
  return {
    id: message.ID,
    subject: message.Subject ?? "",
    from: formatAddress(message.From),
    to: (message.To ?? []).map(formatAddress),
    date: message.Created,
    snippet: message.Snippet ?? "",
  };
}
