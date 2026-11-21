import { describe, expect, it, vi } from "vitest";

// The build-time default (vite.config.ts defines it), set before the module loads.
vi.hoisted(() => {
  (globalThis as { __KEYCRYPT_APP_URL__?: string }).__KEYCRYPT_APP_URL__ =
    "https://vault.example.com";
});

const {
  allowsLocalServers,
  cookieBelongsToServer,
  DEFAULT_SERVER_URL,
  hostPatternFor,
  normalizeServerUrl,
} = await import("./server-url");

describe("normalizeServerUrl", () => {
  it("accepts https addresses and keeps only the origin", () => {
    expect(normalizeServerUrl("https://vault.example.com/vault/unlock?x=1", false)).toEqual({
      ok: true,
      origin: "https://vault.example.com",
    });
    expect(normalizeServerUrl("  https://Vault.Example.com:8443/  ", false)).toEqual({
      ok: true,
      origin: "https://vault.example.com:8443",
    });
  });

  it("assumes https:// when no scheme is typed", () => {
    expect(normalizeServerUrl("keycrypt.example.org", false)).toEqual({
      ok: true,
      origin: "https://keycrypt.example.org",
    });
  });

  it("refuses plain http, except local servers on development builds", () => {
    expect(normalizeServerUrl("http://vault.example.com", false).ok).toBe(false);
    expect(normalizeServerUrl("http://localhost:3000", false).ok).toBe(false);
    expect(normalizeServerUrl("http://localhost:3000", true)).toEqual({
      ok: true,
      origin: "http://localhost:3000",
    });
    expect(normalizeServerUrl("http://127.0.0.1:3210/", true)).toEqual({
      ok: true,
      origin: "http://127.0.0.1:3210",
    });
    // Local builds still refuse http on other hosts.
    expect(normalizeServerUrl("http://vault.example.com", true).ok).toBe(false);
  });

  it("refuses empty input, other schemes and embedded credentials", () => {
    expect(normalizeServerUrl("   ", false)).toMatchObject({ ok: false });
    expect(normalizeServerUrl("ftp://vault.example.com", false)).toMatchObject({ ok: false });
    expect(normalizeServerUrl("javascript:alert(1)", false)).toMatchObject({ ok: false });
    expect(normalizeServerUrl("https://user:pw@vault.example.com", false)).toMatchObject({
      ok: false,
      error: "Leave out any user name or password in the address.",
    });
    expect(normalizeServerUrl("https://exa mple.com", false)).toMatchObject({ ok: false });
  });
});

describe("helpers", () => {
  it("allows local servers only when the build's default is local http", () => {
    expect(DEFAULT_SERVER_URL).toBe("https://vault.example.com");
    expect(allowsLocalServers()).toBe(false);
    expect(allowsLocalServers("http://localhost:3000")).toBe(true);
    expect(allowsLocalServers("http://127.0.0.1:3210")).toBe(true);
    expect(allowsLocalServers("http://vault.example.com")).toBe(false);
    expect(allowsLocalServers("not a url")).toBe(false);
  });

  it("builds a port-less host permission pattern", () => {
    expect(hostPatternFor("https://vault.example.com:8443")).toBe("https://vault.example.com/*");
    expect(hostPatternFor("http://localhost:3210")).toBe("http://localhost/*");
  });

  it("matches session cookies to the chosen server's host", () => {
    expect(cookieBelongsToServer("vault.example.com", "vault.example.com")).toBe(true);
    expect(cookieBelongsToServer("vault.example.com", ".example.com")).toBe(true);
    expect(cookieBelongsToServer("vault.example.com", "other.example.com")).toBe(false);
    expect(cookieBelongsToServer("vault.example.com", "evil-example.com")).toBe(false);
  });
});
