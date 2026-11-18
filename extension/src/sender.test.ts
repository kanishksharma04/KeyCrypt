import { describe, expect, it } from "vitest";
import { isAllowedSender } from "./sender";

const ID = "abcdefghijklmnopabcdefghijklmnop";
const BASE = `chrome-extension://${ID}/`;
const POPUP = { id: ID, url: `${BASE}popup.html` };
const CONTENT_SCRIPT = { id: ID, url: "https://example.com/login", tab: { id: 7 } };

const PAGE_ONLY = ["status", "unlock", "lock", "save-login", "dismiss-save", "sync-save-script"];

describe("isAllowedSender", () => {
  it("lets the popup send every request except login-submitted", () => {
    for (const type of PAGE_ONLY) expect(isAllowedSender(type, POPUP, ID, BASE)).toBe(true);
    expect(isAllowedSender("login-submitted", POPUP, ID, BASE)).toBe(false);
  });

  it("lets a content script send only login-submitted", () => {
    expect(isAllowedSender("login-submitted", CONTENT_SCRIPT, ID, BASE)).toBe(true);
    for (const type of PAGE_ONLY) {
      expect(isAllowedSender(type, CONTENT_SCRIPT, ID, BASE)).toBe(false);
    }
  });

  it("treats the popup opened in a tab (popup.html?tabId=) as an extension page", () => {
    const popupInTab = { id: ID, url: `${BASE}popup.html?tabId=7`, tab: { id: 9 } };
    for (const type of PAGE_ONLY) expect(isAllowedSender(type, popupInTab, ID, BASE)).toBe(true);
    expect(isAllowedSender("login-submitted", popupInTab, ID, BASE)).toBe(false);
  });

  it("refuses a content script without a tab", () => {
    expect(
      isAllowedSender("login-submitted", { id: ID, url: "https://example.com/" }, ID, BASE)
    ).toBe(false);
  });

  it("refuses another extension", () => {
    const other = {
      id: "zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz",
      url: "chrome-extension://zzzz/popup.html",
    };
    expect(isAllowedSender("status", other, ID, BASE)).toBe(false);
    expect(isAllowedSender("login-submitted", { ...other, tab: { id: 1 } }, ID, BASE)).toBe(false);
  });

  it("refuses an extension page with no url, or a url outside the extension", () => {
    expect(isAllowedSender("status", { id: ID }, ID, BASE)).toBe(false);
    expect(isAllowedSender("status", { id: ID, url: "https://example.com/" }, ID, BASE)).toBe(
      false
    );
    expect(
      isAllowedSender("status", { id: ID, url: `chrome-extension://${ID}evil/` }, ID, BASE)
    ).toBe(false);
  });

  it("refuses unknown message types and a missing or odd base URL", () => {
    expect(isAllowedSender("export-vault", POPUP, ID, BASE)).toBe(false);
    expect(isAllowedSender(undefined, POPUP, ID, BASE)).toBe(false);
    expect(isAllowedSender("status", POPUP, ID, "")).toBe(false);
    expect(isAllowedSender("status", { id: ID, url: "https://x/" }, ID, "https://x/")).toBe(false);
    expect(isAllowedSender("status", POPUP, "", BASE)).toBe(false);
  });

  it("works with Firefox's moz-extension pages", () => {
    const uuid = "0b4f5c1e-2a3d-4e5f-8a9b-0c1d2e3f4a5b";
    const base = `moz-extension://${uuid}/`;
    const popup = { id: "keycrypt-extension@keycrypt.app", url: `${base}popup.html` };
    expect(isAllowedSender("status", popup, "keycrypt-extension@keycrypt.app", base)).toBe(true);
  });
});
