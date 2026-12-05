import { signupMode } from "@/lib/signups";
import { isDemoMode } from "@/lib/demo";
import { adminEmails, adminEmailsProblem } from "@/lib/admin";
import { operatorContact } from "@/lib/operator";
import { hasSharedRateLimitStore, isServerless } from "@/lib/rate-limit-store";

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
  // Missing settings a production instance should have are warnings there and
  // merely "off" in development.
  const missing: HealthState = production ? "warn" : "off";
  const admins = adminEmails(env);
  const adminsProblem = adminEmailsProblem(env.ADMIN_EMAILS ?? "");
  const contact = operatorContact(env.OPERATOR_CONTACT);
  return [
    {
      name: "Email (SMTP)",
      state: !set("SMTP_HOST") ? missing : production && !set("EMAIL_FROM") ? "warn" : "ok",
      detail: !set("SMTP_HOST")
        ? "Not configured: no email is sent; new accounts are verified automatically and password reset doesn't work."
        : set("EMAIL_FROM")
          ? "Configured: verification, password-reset and email-change messages are sent."
          : "Configured, but EMAIL_FROM isn't set: mail is sent from a default address your provider will probably reject.",
    },
    {
      name: "Shared rate limits (Upstash Redis)",
      state: hasSharedRateLimitStore(env) ? "ok" : production || isServerless(env) ? "warn" : "off",
      detail: hasSharedRateLimitStore(env)
        ? "Configured: limits hold across all server instances."
        : isServerless(env)
          ? "Not configured on Vercel: each serverless instance keeps its own counters in memory, so rate limits are per instance, not shared."
          : "Not configured: limits are kept in this server's memory and reset on restart. Fine for one container; needed if you run more than one.",
    },
    {
      name: "Daily cleanup job (CRON_SECRET)",
      state: set("CRON_SECRET") ? "ok" : missing,
      detail: set("CRON_SECRET")
        ? "Configured: the scheduler can call /api/cron/prune-audit."
        : "Not set: the app prunes the activity log and Trash itself, at most once a day per instance.",
    },
    {
      name: "Operators (ADMIN_EMAILS)",
      state: adminsProblem ? "warn" : admins.length > 0 ? "ok" : missing,
      detail: adminsProblem
        ? "Malformed: it must be a comma-separated list of email addresses."
        : admins.length > 0
          ? `${admins.length} operator account${admins.length === 1 ? "" : "s"} can open this page.`
          : "Not set: nobody can open the admin page.",
    },
    {
      name: "Operator name (OPERATOR_NAME)",
      state: set("OPERATOR_NAME") ? "ok" : missing,
      detail: set("OPERATOR_NAME")
        ? "Set: shown on /privacy and /terms as who runs this instance."
        : "Not set: /privacy and /terms don't say who runs this instance.",
    },
    {
      name: "Operator contact (OPERATOR_CONTACT)",
      state:
        contact.kind === "email" || contact.kind === "url"
          ? "ok"
          : contact.kind === "text"
            ? "warn"
            : missing,
      detail:
        contact.kind === "email" || contact.kind === "url"
          ? "Set: /privacy and /terms link to it."
          : contact.kind === "text"
            ? "Set, but not an email address or https:// URL, so it is shown as plain text."
            : "Not set: /privacy and /terms say no contact details have been configured.",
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
