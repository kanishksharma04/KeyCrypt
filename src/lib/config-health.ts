import { signupMode } from "@/lib/signups";
import { isDemoMode } from "@/lib/demo";

// What /admin shows about the instance's configuration: which optional
// services are set up. Names and states only, never values. Pure.

type Env = Record<string, string | undefined>;

export type HealthState = "ok" | "off" | "warn";

export interface HealthCheck {
  name: string;
  state: HealthState;
  detail: string;
}

export function configHealth(env: Env = process.env): HealthCheck[] {
  const set = (name: string) => !!env[name]?.trim();
  const production = env.NODE_ENV === "production";
  const mode = signupMode(env);
  return [
    {
      name: "Email (SMTP)",
      state: set("SMTP_HOST") ? "ok" : production ? "warn" : "off",
      detail: set("SMTP_HOST")
        ? "Configured: verification, password-reset and email-change messages are sent."
        : "Not configured: no email is sent; new accounts are verified automatically and password reset doesn't work.",
    },
    {
      name: "Shared rate limits (Upstash Redis)",
      state: set("UPSTASH_REDIS_REST_URL") && set("UPSTASH_REDIS_REST_TOKEN") ? "ok" : "warn",
      detail:
        set("UPSTASH_REDIS_REST_URL") && set("UPSTASH_REDIS_REST_TOKEN")
          ? "Configured: limits hold across all server instances."
          : "Not configured: each server instance keeps its own counters in memory.",
    },
    {
      name: "Daily cleanup job (CRON_SECRET)",
      state: set("CRON_SECRET") ? "ok" : "off",
      detail: set("CRON_SECRET")
        ? "Configured: the scheduler can call /api/cron/prune-audit."
        : "Not set: the app prunes the activity log and Trash itself, at most once a day per instance.",
    },
    {
      name: "Two-factor sign-in (TOTP_ENCRYPTION_KEY)",
      state: set("TOTP_ENCRYPTION_KEY") ? "ok" : "warn",
      detail: set("TOTP_ENCRYPTION_KEY")
        ? "Configured: users can turn on two-factor sign-in."
        : "Not set: two-factor sign-in is unavailable.",
    },
    {
      name: "Sign-ups (SIGNUPS)",
      state:
        mode === "open" ? "ok" : mode === "invite" && !set("SIGNUP_INVITE_CODE") ? "warn" : "ok",
      detail:
        mode === "open"
          ? "Open: anyone can create an account."
          : mode === "invite"
            ? set("SIGNUP_INVITE_CODE")
              ? "Invite only: new accounts need SIGNUP_INVITE_CODE."
              : "Invite only, but SIGNUP_INVITE_CODE isn't set, so nobody can sign up."
            : "Closed: nobody can create an account; existing accounts keep working.",
    },
    {
      name: "Demo mode (DEMO_MODE)",
      state: isDemoMode(env) ? "warn" : "ok",
      detail: isDemoMode(env) ? "On: every page warns people not to store real passwords." : "Off.",
    },
  ];
}
