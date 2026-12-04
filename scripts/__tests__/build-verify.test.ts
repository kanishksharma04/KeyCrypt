import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { resolveBuildId } from "../lib/build-id.mjs";
import {
  assertManifest,
  buildManifest,
  cosignVerifyBlobArgs,
  diffManifests,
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
    // Source maps are left out of the manifest (Vercel doesn't serve them publicly).
    writeFileSync(join(dir, ".next", "static", "chunks", "a.js.map"), "{}");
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

  it("hashes a Vercel Build Output as it will be deployed", () => {
    const { nextDir, publicDir } = fakeBuild();
    const expected = buildManifest({ nextDir, publicDir, version: "0.3.0" });
    // `vercel build` copies .next/static and public/ into .vercel/output/static.
    const out = join(nextDir, "..", ".vercel", "output");
    cpSync(join(nextDir, "static"), join(out, "static", "_next", "static"), { recursive: true });
    cpSync(join(publicDir, "sw.js"), join(out, "static", "sw.js"));
    expect(buildManifest({ nextDir, vercelOutputDir: out, version: "0.3.0" })).toEqual(expected);

    // A file changed in the output (not in .next) shows up.
    writeFileSync(join(out, "static", "_next", "static", "chunks", "a.js"), "tampered");
    const changed = buildManifest({ nextDir, vercelOutputDir: out, version: "0.3.0" });
    expect(changed.files["/_next/static/chunks/a.js"]).toBe(sha256("tampered"));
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

describe("cosignVerifyBlobArgs", () => {
  it("accepts only the signer repository's release workflow on a version tag", () => {
    const args = cosignVerifyBlobArgs({
      manifestPath: "m.json",
      bundlePath: "m.json.sigstore.json",
    });
    expect(args.slice(0, 4)).toEqual(["verify-blob", "m.json", "--bundle", "m.json.sigstore.json"]);
    expect(args).toContain("https://token.actions.githubusercontent.com");
    const identity = new RegExp(args[args.indexOf("--certificate-identity-regexp") + 1]!);
    const wf = "https://github.com/kanishksharma04/KeyCrypt/.github/workflows";
    expect(identity.test(`${wf}/release.yml@refs/tags/v0.4.0`)).toBe(true);
    expect(identity.test(`${wf}/release.yml@refs/heads/main`)).toBe(false);
    expect(identity.test(`${wf}/ci.yml@refs/tags/v0.4.0`)).toBe(false);
    expect(
      identity.test(`${wf.replace("KeyCrypt", "KeyCryptX")}/release.yml@refs/tags/v0.4.0`)
    ).toBe(false);
    expect(
      identity.test(`${wf.replace("github.com", "githubXcom")}/release.yml@refs/tags/v1.0.0`)
    ).toBe(false);
  });

  it("takes another signer repository and refuses anything that isn't one", () => {
    const args = cosignVerifyBlobArgs({ manifestPath: "m", bundlePath: "b", repo: "me/fork" });
    expect(args.join(" ")).toContain("github\\.com/me/fork/");
    expect(() =>
      cosignVerifyBlobArgs({ manifestPath: "m", bundlePath: "b", repo: "x; rm -rf /" })
    ).toThrow();
  });
});

describe("diffManifests", () => {
  const base = {
    format: "keycrypt-build-manifest",
    version: 2,
    keycryptVersion: "0",
    buildId: SHA,
  };
  const a = {
    ...base,
    files: { "/a.js": sha256("a"), "/b.js": sha256("b"), "/c.js": sha256("c") },
  };

  it("finds nothing between identical builds", () => {
    expect(diffManifests(a, structuredClone(a))).toEqual({
      changed: [],
      onlyInA: [],
      onlyInB: [],
      same: true,
    });
  });

  it("lists changed files, files in only one build, and a different build ID", () => {
    const b = {
      ...base,
      files: { "/a.js": sha256("a"), "/b.js": sha256("B"), "/d.js": sha256("d") },
    };
    expect(diffManifests(a, b)).toEqual({
      changed: ["/b.js"],
      onlyInA: ["/c.js"],
      onlyInB: ["/d.js"],
      same: false,
    });
    expect(diffManifests(a, { ...a, buildId: "other" }).same).toBe(false);
  });
});
