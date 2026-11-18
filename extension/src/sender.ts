import type { Request } from "./messages";

// Who may send which message to the background worker (src/background.ts).
//
// Checking only `sender.id` isn't enough: the save-login content script
// (src/save.ts, registered on https://*/* when "Offer to save new logins" is on)
// runs inside web pages and carries this extension's id too. If a page's
// renderer were compromised it could use that script's messaging to ask for
// `status`, which returns the whole decrypted vault. So:
//
//   - everything except "login-submitted" must come from one of the extension's
//     own pages (the popup, also when it's opened in a tab with ?tabId=): a
//     `sender.url` under the extension's base URL (chrome-extension://<id>/ or
//     moz-extension://<uuid>/). The browser sets sender.url from the frame's
//     real URL, and a content script's frame is always the web page, so a page
//     can't pass for the popup;
//   - content scripts (in a tab, on a web page) may only report a submitted
//     login ("login-submitted").
//
// Messages from other extensions are refused outright.

/** The parts of a runtime.MessageSender this check looks at. */
export interface SenderInfo {
  id?: string;
  url?: string;
  tab?: unknown;
}

/** The only message a content script may send. */
const CONTENT_SCRIPT_TYPES: ReadonlySet<string> = new Set<Request["type"]>(["login-submitted"]);

/** Every message type the worker answers, so an unknown type is refused. */
const KNOWN_TYPES: ReadonlySet<string> = new Set<Request["type"]>([
  "status",
  "unlock",
  "lock",
  "save-login",
  "dismiss-save",
  "sync-save-script",
  "login-submitted",
]);

/**
 * Whether the background worker should handle a message of `type` from
 * `sender`. `ownId` is runtime.id; `ownBaseUrl` is runtime.getURL("").
 */
export function isAllowedSender(
  type: unknown,
  sender: SenderInfo,
  ownId: string,
  ownBaseUrl: string
): boolean {
  if (typeof type !== "string" || !KNOWN_TYPES.has(type)) return false;
  if (!ownId || sender.id !== ownId) return false;

  const fromExtensionPage =
    typeof sender.url === "string" &&
    /^(chrome|moz)-extension:\/\/[^/]+\/$/.test(ownBaseUrl) &&
    sender.url.startsWith(ownBaseUrl);

  // One of the extension's own pages: every request but a content script's report.
  if (fromExtensionPage) return !CONTENT_SCRIPT_TYPES.has(type);

  // A content script, running in a web page in a tab: only its report.
  if (sender.tab) return CONTENT_SCRIPT_TYPES.has(type);

  return false;
}
