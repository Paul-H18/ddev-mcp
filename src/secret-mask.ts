/** Replacement for masked values. */
export const MASK = "********";

/**
 * Keys whose (scalar) values are secrets: password, secret, token, key,
 * credential, private key, salt, DSN, authorization, cookie, webhook. Matches
 * snake_case, kebab-case and camelCase (privateKey, apiKey).
 */
const SECRET_KEY =
  /pass(word|wd|phrase)?$|^pwd$|secret|token|keys?$|credential|private|salt|dsn|^authorization$|cookie|webhook|signature/i;

/** Secrets inside strings: URL credentials, bearer tokens, key=value pairs, Slack webhooks, password hashes. */
const STRING_SECRETS: [RegExp, string][] = [
  [/\b([a-z][a-z0-9+.-]*:\/\/)([^:@/\s]*):([^@/\s]+)@/gi, `$1$2:${MASK}@`],
  [/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/g, `$1 ${MASK}`],
  [
    /\b((?:access_|refresh_|api_|auth_|reset_)?(?:token|password|passwd|secret|api_?key|signature|key))(["']?\s*[=:]\s*["']?)[^\s"'&,;}]+/gi,
    `$1$2${MASK}`,
  ],
  [/(hooks\.slack\.com\/services\/)[A-Za-z0-9/]+/g, `$1${MASK}`],
  // bcrypt and argon2 hashes; "/" may arrive JSON-escaped as "\/".
  [/\$2[abxy]\$\d{2}\$(?:\\?[./A-Za-z0-9]){20,53}/g, MASK],
  [/\$argon2(?:id|i|d)\$(?:v=\d+\$)?[mtp]=\d+(?:,[mtp]=\d+)*(?:\$(?:\\?[A-Za-z0-9+/])+){1,2}/g, MASK],
];

/** Mask secrets that appear inside a string. */
export function maskString(value: string): string {
  return STRING_SECRETS.reduce((text, [pattern, replacement]) => text.replace(pattern, replacement), value);
}

/**
 * Copy of `value` with secrets masked: non-empty scalar values under
 * secret-looking keys, and recognisable secrets inside strings. Nested
 * objects are walked, so a key like `auth` still shows its structure.
 * Best effort: it cannot find every secret in free text.
 */
export function maskSecrets(value: unknown, key = ""): unknown {
  if (Array.isArray(value)) return value.map((item) => maskSecrets(item, key));
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, maskSecrets(v, k)]));
  }
  const empty = value === null || value === undefined || value === "" || typeof value === "boolean";
  if (key && SECRET_KEY.test(key) && !empty) return MASK;
  return typeof value === "string" ? maskString(value) : value;
}
