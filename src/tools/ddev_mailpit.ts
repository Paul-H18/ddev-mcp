import { z } from "zod";
import { MODIFYING, READ_ONLY, defineTool, projectNameField, textResult } from "../mcp-helpers.js";
import { assertAccess } from "../access-policy.js";
import {
  deleteAllMessages,
  getMessage,
  listMessages,
  summarizeListEntry,
  summarizeMessage,
} from "../mailpit-service.js";
import { InputError } from "../validation.js";

export default defineTool({
  name: "ddev_mailpit",
  description:
    "Read mails caught by Mailpit in the DDEV project: 'list' recent mails, 'latest' or 'get' (by id) one mail with subject, text and extracted links. 'delete_all' empties the mailbox and needs --allow-write.",
  inputSchema: {
    action: z.enum(["list", "latest", "get", "delete_all"]).describe("What to do"),
    id: z.string().optional().describe("Message ID for 'get' (from 'list')"),
    limit: z.number().int().min(1).max(200).optional().describe("Number of mails for 'list' (default: 20)"),
    project_name: projectNameField,
  },
  access: "read",
  // Reading marks a mail as read in Mailpit, which counts as no change here.
  annotations: (level) => (level === "read" ? { ...READ_ONLY, idempotentHint: false } : MODIFYING),
  async handler({ action, id, limit }, { accessLevel, project }) {
    switch (action) {
      case "list": {
        const result = await listMessages(project, limit ?? 20);
        const messages = (result.messages ?? []).map(summarizeListEntry);
        return textResult(JSON.stringify({ total: result.total ?? messages.length, messages }, null, 2));
      }
      case "latest":
      case "get": {
        if (action === "get" && !id) throw new InputError("'get' needs an id (see action 'list')");
        const message = await getMessage(project, action === "latest" ? "latest" : id!);
        return textResult(JSON.stringify(summarizeMessage(message), null, 2));
      }
      case "delete_all": {
        assertAccess(accessLevel, "write", "Deleting all Mailpit messages");
        await deleteAllMessages(project);
        return textResult("All Mailpit messages deleted.");
      }
      default:
        throw new InputError(`Unknown action '${String(action)}'`);
    }
  },
});
