import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { resolveBuildId } from "../lib/build-id.mjs";
import {
  assertManifest,
  buildManifest,
  scriptPaths,
  sha256,
  verifyAgainstManifest,
} from "../lib/build-verify.mjs";

const SHA = "0123456789abcdef0123456789abcdef01234567";

describe("resolveBuildId", () => {
  it("prefers KEYCRYPT_BUILD_ID, then the CI/host commit SHA", () => {
    expect(resolveBuildId({ KEYCRYPT_BUILD_ID: "v0.3.0", GITHUB_SHA: SHA })).toBe("v0.3.0");
    expect(resolveBuildId({ GITHUB_SHA: SHA.toUpperCase() })).toBe(SHA);
    expect(resolveBuildId({ VERCEL_GIT_COMMIT_SHA: SHA })).toBe(SHA);
  });

  it("refuses an explicit ID that isn't safe in a URL path", () => {
    expect(() => resolveBuildId({ KEYCRYPT_BUILD_ID: "../etc" })).toThrow();
  });

  it("falls back to the git HEAD of this checkout", () => {
    expect(resolveBuildId({})).toMatch(/^([0-9a-f]{40}(-dirty)?|unknown)$/);
  });
});

describe("scriptPaths", () => {
  const page = "https://vault.example/auth/signin";

  it("finds every same-origin script and script preload, once each", () => {
    const html = `
      <link rel="preload" as="script" fetchpriority="low" href="/_next/static/chunks/a.js"/>
      <link rel="modulepreload" href='/_next/static/chunks/b.js'>
      <link rel="stylesheet" href="/_next/static/css/c.css">
      <link rel="preload" as="font" href="/_next/static/media/f.woff2">
      <script src="/_next/static/chunks/a.js" async nonce="abc"></script>
      <script src=https://vault.example/_next/static/chunks/d.js></script>
      <script src="https://cdn.evil.example/_next/static/chunks/e.js"></script>
      <script src="/other/g.js"></script>
      <script nonce="abc">self.__next_f.push([1,"inline"])</script>`;
    expect(scriptPaths(html, page)).toEqual([
      "/_next/static/chunks/a.js",
      "/_next/static/chunks/b.js",
      "/_next/static/chunks/d.js",
      // Outside /_next/static, so not in any manifest: reported as extra.
      "/other/g.js",
    ]);
  });
});

describe("buildManifest", () => {
  function fakeBuild() {
    const dir = mkdtempSync(join(tmpdir(), "kc-build-"));
    mkdirSync(join(dir, ".next", "static", "chunks"), { recursive: true });
    mkdirSync(join(dir, ".next", "static", SHA), { recursive: true });
    mkdirSync(join(dir, "public"), { recursive: true });
    writeFileSync(join(dir, ".next", "BUILD_ID"), `${SHA}\n`);
    writeFileSync(join(dir, ".next", "static", "chunks", "b.js"), "console.log('b')");
    writeFileSync(join(dir, ".next", "static", "chunks", "a.js"), "console.log('a')");
    writeFileSync(
      join(dir, ".next", "static", SHA, "_buildManifest.js"),
      "self.__BUILD_MANIFEST={}"
    );
    writeFileSync(join(dir, "public", "sw.js"), "self.addEventListener('fetch',()=>{})");
    return { nextDir: join(dir, ".next"), publicDir: join(dir, "public") };
  }

  it("hashes every static file and the service worker by served path, sorted, with no timestamps", () => {
    const dirs = fakeBuild();
    const manifest = buildManifest({ ...dirs, version: "0.3.0" });
    expect(manifest).toEqual({
      format: "keycrypt-build-manifest",
      version: 2,
      keycryptVersion: "0.3.0",
      buildId: SHA,
      files: {
        [`/_next/static/${SHA}/_buildManifest.js`]: sha256("self.__BUILD_MANIFEST={}"),
        "/_next/static/chunks/a.js": sha256("console.log('a')"),
        "/_next/static/chunks/b.js": sha256("console.log('b')"),
        "/sw.js": sha256("self.addEventListener('fetch',()=>{})"),
      },
    });
    expect(Object.keys(manifest.files)).toEqual([...Object.keys(manifest.files)].sort());
    // The same build gives the same manifest.
    expect(buildManifest({ ...dirs, version: "0.3.0" })).toEqual(manifest);
    expect(assertManifest(JSON.parse(JSON.stringify(manifest)))).toEqual(manifest);
  });

  it("fails when the service worker is missing", () => {
    const { nextDir } = fakeBuild();
    expect(() =>
      buildManifest({ nextDir, publicDir: join(nextDir, "nowhere"), version: "0" })
    ).toThrow();
  });
});

describe("verifyAgainstManifest", () => {
  const files = {
    "/_next/static/chunks/a.js": sha256("a"),
    "/_next/static/chunks/kdf.worker.js": sha256("worker"),
    "/sw.js": sha256("sw"),
  };
  const manifest = { format: "keycrypt-build-manifest", version: 2, buildId: SHA, files };
  const allServed = [
    { path: "/_next/static/chunks/a.js", sha256: sha256("a") },
    { path: "/_next/static/chunks/kdf.worker.js", sha256: sha256("worker") },
    { path: "/sw.js", sha256: sha256("sw") },
  ];

  it("passes when every listed file matches and pages load only listed scripts", () => {
    const result = verifyAgainstManifest({
      fetched: allServed,
      pageScripts: ["/_next/static/chunks/a.js", "/_next/static/chunks/a.js"],
      manifest,
    });
    expect(result).toEqual({
      matched: Object.keys(files),
      mismatched: [],
      missing: [],
      extra: [],
      ok: true,
    });
  });

  it("reports a tampered file that no page references (such as the KDF worker) as mismatched", () => {
    const fetched = allServed.map((f) =>
      f.path.endsWith("kdf.worker.js") ? { ...f, sha256: sha256("steals passwords") } : f
    );
    const result = verifyAgainstManifest({ fetched, pageScripts: [], manifest });
    expect(result.ok).toBe(false);
    expect(result.mismatched).toEqual([
      {
        path: "/_next/static/chunks/kdf.worker.js",
        expected: sha256("worker"),
        actual: sha256("steals passwords"),
      },
    ]);
  });

  it("reports files that couldn't be fetched, or weren't checked, as missing", () => {
    const result = verifyAgainstManifest({
      fetched: [allServed[0]!, { path: "/sw.js", error: "HTTP 404" }],
      pageScripts: [],
      manifest,
    });
    expect(result.ok).toBe(false);
    expect(result.missing).toEqual([
      { path: "/sw.js", error: "HTTP 404" },
      { path: "/_next/static/chunks/kdf.worker.js", error: "not checked" },
    ]);
  });

  it("reports scripts a page loads that the manifest doesn't list as extra", () => {
    const result = verifyAgainstManifest({
      fetched: allServed,
      pageScripts: ["/_next/static/chunks/a.js", "/_next/static/chunks/injected.js", "/evil.js"],
      manifest,
    });
    expect(result.ok).toBe(false);
    expect(result.extra).toEqual(["/_next/static/chunks/injected.js", "/evil.js"]);
    expect(result.mismatched).toEqual([]);
    expect(result.missing).toEqual([]);
  });
});

describe("assertManifest", () => {
  const good = {
    format: "keycrypt-build-manifest",
    version: 2,
    buildId: SHA,
    files: { "/sw.js": sha256("sw") },
  };

  it("accepts version 2 and older version 1 manifests", () => {
    expect(assertManifest(good)).toBe(good);
    expect(assertManifest({ ...good, version: 1 })).toEqual({ ...good, version: 1 });
  });

  it("rejects other JSON, empty file lists and malformed hashes", () => {
    expect(() => assertManifest({ files: {} })).toThrow(/Not a KeyCrypt build manifest/);
    expect(() => assertManifest(null)).toThrow();
    expect(() => assertManifest({ ...good, version: 3 })).toThrow();
    expect(() => assertManifest({ ...good, files: {} })).toThrow();
    expect(() => assertManifest({ ...good, files: { "/sw.js": "not-a-hash" } })).toThrow();
    expect(() => assertManifest({ ...good, files: { "sw.js": sha256("sw") } })).toThrow();
  });
});
