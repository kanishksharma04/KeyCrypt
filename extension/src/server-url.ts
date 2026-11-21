import { ext } from "./browser";

// Which KeyCrypt server the extension talks to.
//
// The build has a default (KEYCRYPT_APP_URL, the build's own host permission),
// and the user picks the server in the popup on first run, or changes it later.
// The choice is the only thing kept in ext.storage (the "storage" permission):
// a URL, never a key, a password or vault data. Access to a server other than
// the default is requested at runtime for that origin only
// (optional_host_permissions in src/manifest.ts).
//
// Only https:// servers are accepted, since browsers only allow Web Crypto
// there. Builds whose default is a local address (development and tests) also
// accept http://localhost and http://127.0.0.1.

/** The build's default server (an origin). */
export const DEFAULT_SERVER_URL: string = __KEYCRYPT_APP_URL__;

const STORAGE_KEY = "serverUrl";
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** Whether this build may use http:// on a local address (its default is local). */
export function allowsLocalServers(defaultUrl: string = DEFAULT_SERVER_URL): boolean {
  try {
    const url = new URL(defaultUrl);
    return url.protocol === "http:" && LOCAL_HOSTS.has(url.hostname);
  } catch {
    return false;
  }
}

export type ServerUrlResult = { ok: true; origin: string } | { ok: false; error: string };

/**
 * Checks what the user typed and returns the server's origin
 * (scheme, host and port, no path). "vault.example.com" means https://.
 */
export function normalizeServerUrl(
  input: string,
  allowLocal: boolean = allowsLocalServers()
): ServerUrlResult {
  const raw = input.trim();
  if (!raw) return { ok: false, error: "Enter your KeyCrypt server's address." };
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    return { ok: false, error: "That isn't a web address." };
  }
  if (url.username || url.password) {
    return { ok: false, error: "Leave out any user name or password in the address." };
  }
  const local = LOCAL_HOSTS.has(url.hostname);
  if (url.protocol === "https:") return { ok: true, origin: url.origin };
  if (url.protocol === "http:" && local && allowLocal) return { ok: true, origin: url.origin };
  return {
    ok: false,
    error: "Use the server's https:// address. Browsers only allow KeyCrypt's encryption there.",
  };
}

/** The host permission pattern for a server: scheme + host, any port. */
export function hostPatternFor(origin: string): string {
  const url = new URL(origin);
  return `${url.protocol}//${url.hostname}/*`;
}

/** Whether a cookie for `cookieDomain` belongs to the server on `serverHost`. */
export function cookieBelongsToServer(serverHost: string, cookieDomain: string): boolean {
  const domain = cookieDomain.replace(/^\./, "").toLowerCase();
  const host = serverHost.toLowerCase();
  return host === domain || host.endsWith(`.${domain}`);
}

/** The server the user chose, or null if they haven't chosen one yet. */
export async function getChosenServerUrl(): Promise<string | null> {
  const stored = (await ext.storage.local.get(STORAGE_KEY))[STORAGE_KEY];
  if (typeof stored !== "string") return null;
  const checked = normalizeServerUrl(stored);
  return checked.ok ? checked.origin : null;
}

/** The server to talk to: the chosen one, or the build's default. */
export async function getServerUrl(): Promise<string> {
  return (await getChosenServerUrl()) ?? DEFAULT_SERVER_URL;
}

export async function setServerUrl(origin: string): Promise<void> {
  await ext.storage.local.set({ [STORAGE_KEY]: origin });
}

/** Calls `listener` when the chosen server changes (from any extension page). */
export function onServerUrlChanged(listener: () => void): void {
  ext.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && STORAGE_KEY in changes) listener();
  });
}
