"use server";

import { headers } from "next/headers";
import { db } from "@/lib/db";
import { logAudit } from "@/lib/audit";
import { hashPassword } from "@/lib/password";
import { generateToken, consumeToken } from "@/lib/tokens";
import { emailDeliveryAvailable, sendVerificationEmail, sendPasswordResetEmail } from "@/lib/email";
import { mailErrorCode } from "@/lib/mail-error";
import { PASSWORD_RESET_UNAVAILABLE } from "@/lib/action-errors";
import { rateLimiters } from "@/lib/rate-limit";
import { getClientIp } from "@/lib/client-ip";
import { byEmail } from "@/lib/user-email";
import {
  INVALID_INVITE_MESSAGE,
  inviteCodeMatches,
  signupMode,
  SIGNUPS_CLOSED_MESSAGE,
} from "@/lib/signups";
import {
  signUpSchema,
  forgotPasswordSchema,
  resetPasswordSchema,
  type SignUpInput,
  type ForgotPasswordInput,
  type ResetPasswordInput,
} from "@/schemas/auth";
import { INVALID_INPUT, tokenSchema, verifyEmailInput } from "@/schemas/server";

type ActionResult = { error: string } | { success: true; message?: string; emailSent?: boolean };

// Sign-in has no server action: the form calls next-auth/react signIn() and all
// checks (including rate limiting) run in src/lib/authorize-credentials.ts.

// ─── Sign Up ──────────────────────────────────────────────────────────────────

export async function signUpAction(data: SignUpInput): Promise<ActionResult> {
  const parsed = await signUpSchema.safeParseAsync(data);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    return { error: first?.message ?? "Invalid input" };
  }

  // SIGNUPS (src/lib/signups.ts). These answers depend only on the instance's
  // setting and the invite code, never on whether the email has an account.
  const mode = signupMode();
  if (mode === "closed") return { error: SIGNUPS_CLOSED_MESSAGE };

  const ip = getClientIp(await headers());
  if (await rateLimiters.signUp(ip)) {
    return { error: "Too many accounts created from this IP. Try again later." };
  }

  // After the rate limit, so invite codes can't be guessed quickly.
  if (mode === "invite" && !inviteCodeMatches(parsed.data.inviteCode ?? "")) {
    return { error: INVALID_INVITE_MESSAGE };
  }

  // Always return success even if email exists — prevents enumeration.
  // Case-insensitive, so "Alice@x.com" can't open a second "alice@x.com" account.
  const existing = await db.user.findFirst({
    ...byEmail(parsed.data.email),
    select: { id: true },
  });

  if (!existing) {
    const passwordHash = await hashPassword(parsed.data.password);

    // In production, email verification requires SMTP. If no SMTP is configured,
    // auto-verify immediately so the account is immediately usable.
    const smtpConfigured = process.env.NODE_ENV !== "production" || !!process.env.SMTP_HOST;

    const user = await db.user.create({
      data: {
        name: parsed.data.name,
        email: parsed.data.email,
        passwordHash,
        emailVerified: smtpConfigured ? null : new Date(),
      },
    });

    let emailSent = false;
    if (smtpConfigured) {
      try {
        const token = await generateToken("verify", user.email);
        await sendVerificationEmail(user.email, token);
        emailSent = true;
      } catch {
        // Email delivery failed — auto-verify so the account isn't locked out
        await db.user.update({
          where: { id: user.id },
          data: { emailVerified: new Date() },
        });
      }
    }

    await logAudit(user.id, "auth.signup");

    return { success: true, emailSent };
  }

  return { success: true, emailSent: false };
}

// ─── Verify Email ─────────────────────────────────────────────────────────────

export async function verifyEmailAction(email: string, token: string): Promise<ActionResult> {
  const parsed = verifyEmailInput.safeParse({ email, token });
  if (!parsed.success) return { error: INVALID_INPUT };

  const linkError = { error: "Invalid or expired verification link." };
  const valid = await consumeToken("verify", parsed.data.email, parsed.data.token);
  if (!valid) return linkError;

  const user = await db.user.findFirst({ ...byEmail(parsed.data.email), select: { id: true } });
  if (!user) return linkError;

  await db.user.update({ where: { id: user.id }, data: { emailVerified: new Date() } });

  return { success: true };
}

// ─── Forgot Password ──────────────────────────────────────────────────────────

export async function forgotPasswordAction(data: ForgotPasswordInput): Promise<ActionResult> {
  const parsed = forgotPasswordSchema.safeParse(data);
  if (!parsed.success) return { error: "Invalid email address" };

  // Same answer for every address, so it reveals nothing about which accounts exist.
  if (!emailDeliveryAvailable()) return { error: PASSWORD_RESET_UNAVAILABLE };

  if (await rateLimiters.passwordReset(parsed.data.email)) {
    return { error: "Too many requests. Try again in an hour." };
  }

  // Always return success — prevents email enumeration
  const user = await db.user.findFirst({
    ...byEmail(parsed.data.email),
    select: { email: true, passwordHash: true },
  });

  // Only send reset email for credential-based accounts (not OAuth-only)
  if (user?.passwordHash) {
    const token = await generateToken("reset", user.email);
    try {
      await sendPasswordResetEmail(user.email, token);
    } catch (error) {
      // Still "success": an error here would tell the caller that the account exists.
      // The log gets the error code only, never the address or the SMTP reply.
      const code = mailErrorCode(error);
      console.error(`[auth] Password reset email failed${code ? ` (${code})` : ""}.`);
    }
  }

  return { success: true };
}

// ─── Reset Password ───────────────────────────────────────────────────────────

export async function resetPasswordAction(data: ResetPasswordInput): Promise<ActionResult> {
  const parsed = await resetPasswordSchema.safeParseAsync(data);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    return { error: first?.message ?? "Invalid input" };
  }

  const resetLinkError = { error: "Invalid or expired reset link. Request a new one." };
  // The shared form schema only requires a token; check its exact format here.
  if (!tokenSchema.safeParse(parsed.data.token).success) return resetLinkError;

  const valid = await consumeToken("reset", parsed.data.email, parsed.data.token);
  if (!valid) return resetLinkError;

  const user = await db.user.findFirst({ ...byEmail(parsed.data.email), select: { id: true } });
  if (!user) return resetLinkError;

  const passwordHash = await hashPassword(parsed.data.password);
  // Bumping tokenVersion ends every existing (JWT) session for this account
  // within TOKEN_VERSION_CHECK_INTERVAL_MS (src/lib/session-version.ts).
  await db.user.update({
    where: { id: user.id },
    data: { passwordHash, tokenVersion: { increment: 1 } },
  });

  return { success: true };
}
