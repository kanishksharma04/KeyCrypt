import nodemailer from "nodemailer";
import { appUrl } from "@/lib/app-url";

const FROM = process.env.EMAIL_FROM ?? "KeyCrypt <noreply@keycrypt.app>";

/**
 * End-to-end runs (a production build without SMTP) log emails instead of
 * sending them, only with both E2E=1 and E2E_EMAIL_LOG=1 (playwright.config.ts).
 */
function isE2EEmailLog(): boolean {
  return process.env.E2E === "1" && process.env.E2E_EMAIL_LOG === "1";
}

/** Whether this server can deliver email (SMTP in production; logged in development). */
export function emailDeliveryAvailable(): boolean {
  return process.env.NODE_ENV !== "production" || !!process.env.SMTP_HOST || isE2EEmailLog();
}

/** Escapes text placed inside an email's HTML (addresses come from validated input). */
function html(text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

async function getTransport() {
  // In development, log emails to the console instead of sending
  if (process.env.NODE_ENV !== "production" || isE2EEmailLog()) {
    return nodemailer.createTransport({ jsonTransport: true });
  }
  return nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT ?? 587),
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
  });
}

async function send(to: string, subject: string, html: string) {
  const transport = await getTransport();
  const info = await transport.sendMail({ from: FROM, to, subject, html });

  if (process.env.NODE_ENV !== "production") {
    // Surface the email link in the server console so devs can click it
    console.log(`\n📧 [DEV EMAIL] To: ${to} | Subject: ${subject}`);
    const link = html.match(/href="([^"]+)"/)?.[1];
    if (link) console.log(`   Link: ${link}\n`);
  }

  return info;
}

export async function sendVerificationEmail(email: string, token: string) {
  const url = `${appUrl()}/auth/verify-email?email=${encodeURIComponent(email)}&token=${token}`;
  return send(
    email,
    "Verify your KeyCrypt email",
    `<p>Click the link below to verify your email. It expires in 24 hours.</p>
     <p><a href="${url}">${url}</a></p>`
  );
}

export async function sendPasswordResetEmail(email: string, token: string) {
  const url = `${appUrl()}/auth/reset-password?email=${encodeURIComponent(email)}&token=${token}`;
  return send(
    email,
    "Reset your KeyCrypt password",
    `<p>Click the link below to reset your password. It expires in 1 hour.</p>
     <p><a href="${url}">${url}</a></p>
     <p>If you did not request this, ignore this email.</p>`
  );
}

// ─── Operator test email (src/server/admin-actions.ts) ─────────────────────

export const TEST_EMAIL_SUBJECT = "KeyCrypt test email";

/** To the signed-in operator's own address: a fixed message with no links. */
export async function sendTestEmail(to: string) {
  return send(
    to,
    TEST_EMAIL_SUBJECT,
    `<p>This is a test email from the admin page of your KeyCrypt server. If you can read it,
     email delivery works.</p>
     <p>You can delete it. Nothing needs to be done.</p>`
  );
}

// ─── Email change (src/server/account-actions.ts) ──────────────────────────

/** To the NEW address: the link that completes the change (1 hour, single use). */
export async function sendEmailChangeConfirmation(newEmail: string, userId: string, token: string) {
  const url =
    `${appUrl()}/auth/change-email?uid=${encodeURIComponent(userId)}` +
    `&email=${encodeURIComponent(newEmail)}&token=${token}`;
  return send(
    newEmail,
    "Confirm your new KeyCrypt email address",
    `<p>Someone asked to use this address for their KeyCrypt account. If that was you, open the
     link below and confirm. It expires in 1 hour.</p>
     <p><a href="${url}">${url}</a></p>
     <p>Changing it signs you out everywhere. If you didn't ask for this, ignore this email.</p>`
  );
}

/** To the CURRENT address: a change was requested. */
export async function sendEmailChangeNotice(currentEmail: string, newEmail: string) {
  return send(
    currentEmail,
    "Your KeyCrypt email address is being changed",
    `<p>Someone signed in to your KeyCrypt account asked to change its email address to
     <strong>${html(newEmail)}</strong>. The change only happens if that address is confirmed.</p>
     <p>If this wasn't you, sign in, change your account password, and choose "Sign out of all
     devices" in Settings.</p>`
  );
}

/**
 * To a NEW address that already belongs to an account: explains why no link
 * came, without telling the person who asked (they see the same answer either way).
 */
export async function sendEmailTakenNotice(newEmail: string) {
  return send(
    newEmail,
    "This address already has a KeyCrypt account",
    `<p>Someone asked to move a KeyCrypt account to this address, but it already belongs to an
     account, so nothing was changed. If you didn't ask for this, ignore this email.</p>`
  );
}
