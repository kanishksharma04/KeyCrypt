import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { resolveBuildId } from "../lib/build-id.mjs";
import {
  assertManifest,
  buildManifest,
  compareWithManifest,
  scriptPaths,
  sha256,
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

  it("finds same-origin /_next/static scripts and script preloads, once each", () => {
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
    ]);
  });
});

describe("buildManifest and compareWithManifest", () => {
  function fakeBuild() {
    const dir = mkdtempSync(join(tmpdir(), "kc-build-"));
    mkdirSync(join(dir, "static", "chunks"), { recursive: true });
    mkdirSync(join(dir, "static", SHA), { recursive: true });
    writeFileSync(join(dir, "BUILD_ID"), `${SHA}\n`);
    writeFileSync(join(dir, "static", "chunks", "b.js"), "console.log('b')");
    writeFileSync(join(dir, "static", "chunks", "a.js"), "console.log('a')");
    writeFileSync(join(dir, "static", SHA, "_buildManifest.js"), "self.__BUILD_MANIFEST={}");
    return dir;
  }

  it("hashes every static file by its served path, sorted, with no timestamps", () => {
    const dir = fakeBuild();
    const manifest = buildManifest({ nextDir: dir, version: "0.3.0" });
    expect(manifest).toEqual({
      format: "keycrypt-build-manifest",
      version: 1,
      keycryptVersion: "0.3.0",
      buildId: SHA,
      files: {
        [`/_next/static/${SHA}/_buildManifest.js`]: sha256("self.__BUILD_MANIFEST={}"),
        "/_next/static/chunks/a.js": sha256("console.log('a')"),
        "/_next/static/chunks/b.js": sha256("console.log('b')"),
      },
    });
    expect(Object.keys(manifest.files)).toEqual([...Object.keys(manifest.files)].sort());
    // The same build gives the same manifest.
    expect(buildManifest({ nextDir: dir, version: "0.3.0" })).toEqual(manifest);
    expect(assertManifest(JSON.parse(JSON.stringify(manifest)))).toEqual(manifest);
  });

  it("reports matches, changed scripts and scripts the manifest doesn't list", () => {
    const manifest = buildManifest({ nextDir: fakeBuild(), version: "0.3.0" });
    const result = compareWithManifest(
      [
        { path: "/_next/static/chunks/a.js", sha256: sha256("console.log('a')") },
        { path: "/_next/static/chunks/b.js", sha256: sha256("console.log('tampered')") },
        { path: "/_next/static/chunks/new.js", sha256: sha256("x") },
      ],
      manifest
    );
    expect(result.ok).toBe(false);
    expect(result.matched).toEqual(["/_next/static/chunks/a.js"]);
    expect(result.mismatched).toEqual([
      {
        path: "/_next/static/chunks/b.js",
        expected: sha256("console.log('b')"),
        actual: sha256("console.log('tampered')"),
      },
    ]);
    expect(result.unknown).toEqual(["/_next/static/chunks/new.js"]);

    expect(
      compareWithManifest(
        [{ path: "/_next/static/chunks/a.js", sha256: sha256("console.log('a')") }],
        manifest
      ).ok
    ).toBe(true);
  });

  it("assertManifest rejects other JSON", () => {
    expect(() => assertManifest({ files: {} })).toThrow(/Not a KeyCrypt build manifest/);
    expect(() => assertManifest(null)).toThrow();
  });
});
