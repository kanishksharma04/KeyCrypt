import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";

// Runs the real public/sw.js in a sandbox with a fake `self` and `caches`, to
// check that its caches are named per build and that activating it deletes
// every other keycrypt-* cache (and nothing else).

const SOURCE = readFileSync(resolve(__dirname, "../../public/sw.js"), "utf8");

type Handler = (event: { waitUntil(p: Promise<unknown>): void; data?: unknown }) => void;

function loadWorker(scriptUrl: string, existingCaches: string[]) {
  const names = new Set(existingCaches);
  const handlers = new Map<string, Handler>();
  const pending: Promise<unknown>[] = [];
  const self = {
    location: { href: scriptUrl, origin: new URL(scriptUrl).origin },
    addEventListener: (type: string, fn: Handler) => handlers.set(type, fn),
    skipWaiting: () => undefined,
    clients: { claim: async () => undefined },
  };
  const caches = {
    keys: async () => [...names],
    delete: async (name: string) => names.delete(name),
    open: async (name: string) => {
      names.add(name);
      return {
        match: async () => undefined,
        add: async () => undefined,
        put: async () => undefined,
      };
    },
    match: async () => undefined,
  };
  runInNewContext(SOURCE, {
    self,
    caches,
    URL,
    Set,
    Response,
    fetch: async () => new Response("", { status: 503 }),
  });
  const fire = async (type: string) => {
    handlers.get(type)?.({ waitUntil: (p) => void pending.push(p) });
    await Promise.all(pending);
  };
  return { names, fire };
}

describe("public/sw.js cache versions", () => {
  it("deletes older builds' caches and the old fixed names on activate, keeping its own", async () => {
    const worker = loadWorker("https://vault.example/sw.js?v=abc123", [
      "keycrypt-shell-v1",
      "keycrypt-static-v1",
      "keycrypt-shell-oldbuild",
      "keycrypt-static-oldbuild",
      "keycrypt-shell-abc123",
      "keycrypt-static-abc123",
      "someone-elses-cache",
    ]);
    await worker.fire("activate");
    expect([...worker.names].sort()).toEqual([
      "keycrypt-shell-abc123",
      "keycrypt-static-abc123",
      "someone-elses-cache",
    ]);
  });

  it("names its caches 'dev' when the version is missing or unsafe", async () => {
    for (const url of [
      "https://vault.example/sw.js",
      "https://vault.example/sw.js?v=",
      "https://vault.example/sw.js?v=../../x",
      `https://vault.example/sw.js?v=${"a".repeat(81)}`,
    ]) {
      const worker = loadWorker(url, ["keycrypt-static-dev", "keycrypt-static-v1"]);
      await worker.fire("activate");
      expect([...worker.names]).toEqual(["keycrypt-static-dev"]);
    }
  });
});
