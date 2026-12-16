/** Shorten text to `max` characters, keeping its start (or its end for logs and test output). */
export function truncate(text: string, max: number, keep: "head" | "tail" = "head"): string {
  if (text.length <= max) return text;
  const dropped = text.length - max;
  return keep === "head"
    ? `${text.slice(0, max)}\n… [truncated ${dropped} characters]`
    : `[truncated ${dropped} characters] …\n${text.slice(-max)}`;
}
