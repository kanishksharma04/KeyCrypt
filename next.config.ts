import type { NextConfig } from "next";
import { resolveBuildId } from "./scripts/lib/build-id.mjs";

// The build ID is the git commit SHA (docs/verifying-builds.md), so two builds of
// the same commit with the same NEXT_PUBLIC_APP_URL produce the same files.
const buildId = resolveBuildId();

const nextConfig: NextConfig = {
  reactStrictMode: true,
  generateBuildId: async () => buildId,
  // Served by /.well-known/keycrypt-build.json, so a deployment says what it was built from.
  env: { KEYCRYPT_BUILD_ID: buildId },
  // Self-contained server in .next/standalone (with only the node_modules it
  // needs) for the Docker image; see Dockerfile.
  output: "standalone",
  // Every item or folder write carries the vault manifest (docs/adr/0003-vault-integrity.md),
  // and key rotation sends every item, so server actions take more than the 1 MB default.
  experimental: {
    serverActions: { bodySizeLimit: "8mb" },
  },
  // Silence workspace-root detection warning when parent lockfiles exist
  turbopack: {
    root: __dirname,
    rules: {
      // The blog's posts (docs/blog/*.md) are compiled in as strings by
      // import.meta.glob(..., { query: "?raw" }) in src/features/blog/posts.ts.
      "*.md": { condition: { query: "?raw" }, type: "text" },
    },
  },

  // Legacy route: the dashboard moved to /vault/dashboard.
  async redirects() {
    return [{ source: "/dashboard", destination: "/vault/dashboard", permanent: true }];
  },

  // Static security headers applied on every response.
  // CSP and HSTS are set dynamically in src/proxy.ts (nonce-based per request).
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          // Clickjacking defence (belt-and-suspenders with CSP frame-ancestors)
          { key: "X-Frame-Options", value: "DENY" },
          // Prevent MIME-type sniffing
          { key: "X-Content-Type-Options", value: "nosniff" },
          // Limit referrer info to origin on cross-origin requests
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          // Disable camera, mic, geolocation — none needed in a password manager
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=()",
          },
        ],
      },
    ];
  },
};

export default nextConfig;
