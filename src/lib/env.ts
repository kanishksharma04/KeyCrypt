import { z } from "zod";
import { adminEmailsProblem } from "@/lib/admin";
import {
  AUDIT_RETENTION_MAX_DAYS,
  AUDIT_RETENTION_MIN_DAYS,
  parseAuditRetentionDays,
} from "@/lib/audit-retention";

// Validate required server-side environment variables at startup.
// Import this module in the root layout so errors surface immediately,
// not when a route handler first tries to use a missing variable.
const schema = z
  .object({
    DATABASE_URL: z.string().url("DATABASE_URL must be a valid connection URL"),
    AUTH_SECRET: z.string().min(32, "AUTH_SECRET must be at least 32 characters"),
    NEXT_PUBLIC_APP_URL: z
      .string()
      .url("NEXT_PUBLIC_APP_URL must be a valid URL")
      .optional()
      .default("http://localhost:3000"),
    NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
    // Optional shared rate-limit store (src/lib/rate-limit.ts). Set both or neither.
    UPSTASH_REDIS_REST_URL: z.string().url("UPSTASH_REDIS_REST_URL must be a valid URL").optional(),
    UPSTASH_REDIS_REST_TOKEN: z.string().min(1).optional(),
    // Optional: enables two-factor sign-in. 32 random bytes, base64
    // (openssl rand -base64 32). Encrypts users' TOTP secrets at rest.
    // A public demo instance: shows a "don't store real passwords" banner (src/lib/demo.ts).
    DEMO_MODE: z.enum(["0", "1", "true", "false"]).optional(),
    // Days the activity log is kept (src/lib/audit-retention.ts). Default 180.
    AUDIT_RETENTION_DAYS: z
      .string()
      .refine((v) => parseAuditRetentionDays(v) !== null, {
        message: `AUDIT_RETENTION_DAYS must be a whole number of days from ${AUDIT_RETENTION_MIN_DAYS} to ${AUDIT_RETENTION_MAX_DAYS}`,
      })
      .optional(),
    // Who may sign up (src/lib/signups.ts). Default "open".
    SIGNUPS: z.enum(["open", "invite", "closed"]).optional(),
    // Operators who may open /admin (src/lib/admin.ts): comma-separated emails.
    ADMIN_EMAILS: z
      .string()
      .refine((v) => adminEmailsProblem(v) === null, {
        message: "ADMIN_EMAILS must be a comma-separated list of email addresses",
      })
      .optional(),
    // Required when SIGNUPS=invite.
    SIGNUP_INVITE_CODE: z
      .string()
      .min(12, "SIGNUP_INVITE_CODE must be at least 12 characters")
      .optional(),
    TOTP_ENCRYPTION_KEY: z
      .string()
      .refine((v) => Buffer.from(v, "base64").byteLength === 32, {
        message: "TOTP_ENCRYPTION_KEY must be 32 random bytes, base64-encoded",
      })
      .optional(),
  })
  .refine((e) => !!e.UPSTASH_REDIS_REST_URL === !!e.UPSTASH_REDIS_REST_TOKEN, {
    message: "Set both UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN, or neither",
    path: ["UPSTASH_REDIS_REST_URL"],
  })
  .refine((e) => e.SIGNUPS !== "invite" || !!e.SIGNUP_INVITE_CODE, {
    message: "SIGNUPS=invite needs SIGNUP_INVITE_CODE",
    path: ["SIGNUP_INVITE_CODE"],
  });

// An empty variable counts as unset: docker-compose passes optional ones as ""
// (e.g. TOTP_ENCRYPTION_KEY: ${TOTP_ENCRYPTION_KEY:-}).
const parsed = schema.safeParse(
  Object.fromEntries(Object.entries(process.env).filter(([, value]) => value !== ""))
);

if (!parsed.success) {
  const issues = parsed.error.issues.map((i) => `  ${i.path.join(".")}: ${i.message}`).join("\n");
  throw new Error(`Missing or invalid environment variables:\n${issues}`);
}

export const env = parsed.data;
