import { env } from "@/lib/env";

// The app's public URL, read when the server runs rather than inlined when it is
// built. Next.js replaces `process.env.NEXT_PUBLIC_*` with the build-time value
// (Turbopack even folds `process.env[constant]`), but `env` is parsed from
// Object.entries(process.env) at start-up, so one build (the published Docker
// image) works at whatever address it's deployed to.

export function appUrl(): string {
  return env.NEXT_PUBLIC_APP_URL;
}
