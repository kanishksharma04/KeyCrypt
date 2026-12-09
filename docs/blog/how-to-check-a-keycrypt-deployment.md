---
title: How to check that a KeyCrypt deployment runs the published build
date: 2026-12-09
summary: Five commands that show whether a KeyCrypt server is sending your browser exactly the code a release published, and what that check can and can't tell you.
status: published
---

# How to check that a KeyCrypt deployment runs the published build

KeyCrypt encrypts your vault in your browser, with JavaScript the server sends you. That's the
weak point of every web-based password manager: if a server sent different JavaScript, it could
capture your master password the next time you unlock. You can't stop a server from doing that,
but you can check what it's sending. This post walks through that check against the hosted demo,
with the exact commands and their output. The full reference is
[Verifying the code a KeyCrypt deployment serves](../verifying-builds.md).

## What a release publishes

Every release (since 0.4.0) is built once, by a GitHub Actions workflow, from the tagged commit.
The workflow hashes every file the app serves from `/_next/static` and the service worker
`/sw.js` with SHA-256, writes them to `build-manifest.sha256.json`, signs that file with
[Sigstore](https://www.sigstore.dev/), and attaches both to the
[GitHub Release](https://github.com/kanishksharma04/KeyCrypt/releases). Then it deploys exactly
those files. Nothing is rebuilt on the hosting side.

Checking a deployment means three things: finding which release it claims to be, confirming that
the release's manifest really came from KeyCrypt's release workflow, and downloading every file
the manifest lists from the deployment to compare hashes.

## What you need

- `git` and Node.js 22 or newer. The checking script uses only Node's built-in modules, so there's
  nothing to install.
- `curl`.
- [cosign](https://docs.sigstore.dev/cosign/system_config/installation/), to check signatures.
  You can run the hash check without it, but then you're trusting that the manifest you downloaded
  is the real one.

## 1. Ask the deployment what it is

Every KeyCrypt deployment answers at `/.well-known/keycrypt-build.json`:

```bash
curl -s https://keycrypt-woad.vercel.app/.well-known/keycrypt-build.json
```

```json
{
  "name": "keycrypt",
  "version": "0.5.0",
  "buildId": "4cd115b228ceb4ac3c438af266a9179e2b654b8a",
  "source": "https://github.com/kanishksharma04/KeyCrypt",
  "manifest": "https://github.com/kanishksharma04/KeyCrypt/releases/download/v0.5.0/build-manifest.sha256.json",
  "verify": "https://github.com/kanishksharma04/KeyCrypt/blob/main/docs/verifying-builds.md"
}
```

The `buildId` is the git commit the build came from. This is only a claim: the next steps check it.

## 2. Get the script and that release's manifest

```bash
git clone https://github.com/kanishksharma04/KeyCrypt.git && cd KeyCrypt
curl -sLO https://github.com/kanishksharma04/KeyCrypt/releases/download/v0.5.0/build-manifest.sha256.json
curl -sLO https://github.com/kanishksharma04/KeyCrypt/releases/download/v0.5.0/build-manifest.sha256.json.sigstore.json
```

Use the version the deployment reported in step 1 in place of `v0.5.0`.

## 3. Check the manifest's signature

```bash
cosign verify-blob build-manifest.sha256.json \
  --bundle build-manifest.sha256.json.sigstore.json \
  --certificate-identity "https://github.com/kanishksharma04/KeyCrypt/.github/workflows/release.yml@refs/tags/v0.5.0" \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com
```

It prints `Verified OK` when the manifest was signed by KeyCrypt's release workflow running for
that tag. Sigstore's signatures are "keyless": GitHub vouches for which workflow ran, and every
signature is recorded in a public transparency log, so there's no long-lived signing key that
could be stolen.

## 4. Compare every file

```bash
node scripts/verify-deployment.mjs https://keycrypt-woad.vercel.app --manifest build-manifest.sha256.json
```

Run against the demo while it served 0.5.0, it printed:

```
✓ build ID: deployment 4cd115b228ceb4ac3c438af266a9179e2b654b8a, manifest 4cd115b228ceb4ac3c438af266a9179e2b654b8a (KeyCrypt 0.5.0)
  fetched 97 files listed in the manifest
  /: 15 scripts
  /auth/signin: 18 scripts
  /auth/signup: 17 scripts
  /offline: 17 scripts
  /privacy: 12 scripts
  /terms: 12 scripts

MATCH: all 97 files match build 4cd115b228ceb4ac3c438af266a9179e2b654b8a, and the pages load nothing else.
```

The script does three things:

1. It compares the deployment's build ID with the manifest's.
2. It downloads every file the manifest lists and hashes it. That includes the code of pages you
   can only see when signed in, such as the unlock page, plus the Argon2id worker that turns your
   master password into a key, and the service worker.
3. It loads the pages anyone can open without an account and checks that every script they
   reference is in the manifest, so a page can't quietly pull in something extra.

Steps 3 and 4 can be done in one go: add `--verify-signature` to the command above and the script
runs cosign on the manifest first (it fails if cosign isn't installed).

## What a failure looks like

If anything differs, the script lists it under one of three headings and exits with status 1:
**Mismatched** (served, but with a different hash), **Missing** (in the manifest, but not served)
and **Extra** (a page loads a script the manifest doesn't list). The last line then starts with
`MISMATCH:` and counts each kind. Any of these means the deployment isn't serving the published
build. If you see one on a deployment you rely on, don't unlock your vault there; report it to
whoever runs it, or to KeyCrypt's maintainer through [SECURITY.md](../../SECURITY.md) if it's the
hosted demo.

## The Docker image

The image on GHCR is signed the same way, by digest, so every tag and platform of a release is
covered:

```bash
cosign verify ghcr.io/kanishksharma04/keycrypt:0.5.0 \
  --certificate-identity "https://github.com/kanishksharma04/KeyCrypt/.github/workflows/docker-publish.yml@refs/tags/v0.5.0" \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com
```

## If you host KeyCrypt yourself

Build it, write a manifest of your own build, and check your instance against it:

```bash
pnpm install --frozen-lockfile
DATABASE_URL=postgresql://build:build@localhost:5432/build \
AUTH_SECRET=build-time-placeholder-not-a-secret-0123456789 \
  pnpm build                              # no database is contacted while building
pnpm build:manifest                       # writes build-manifest.sha256.json
pnpm verify:deployment https://your-keycrypt.example
```

Two builds of the same commit come out byte-identical as long as they share the same
`NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` (Next.js derives server-action ids from it); the reference
explains the other inputs that matter.

## What this check can't tell you

- **It shows what you were served, when you checked.** A malicious server could send the
  published build to you and something else to someone else, or to you tomorrow. Each person can
  only check their own responses.
- **"Same as published" isn't "safe".** If the source code, a dependency or the release workflow
  were compromised, the manifest would describe the compromised build and the check would pass.
  That's what code review and an independent audit are for. KeyCrypt hasn't had one yet.
- **It doesn't cover the page's HTML, inline scripts or the server's own code.** Inline scripts
  carry per-request data and can't be hashed in advance; the Content Security Policy only lets
  scripts with that request's nonce run. Server code never reaches your browser, and the design
  means the server never receives your master password or decrypted data anyway, as long as the
  code in your browser is genuine.
- **It doesn't cover the browser extension**, which comes from your browser's extension store.
  Compare it with a build of `extension/` from the same commit.

None of this makes a web-based password manager as hard to tamper with as an app whose updates
are signed and installed by your operating system. It does turn "trust the server" into something
you can check, and anyone who checks makes swapping the code riskier for whoever tries it.
