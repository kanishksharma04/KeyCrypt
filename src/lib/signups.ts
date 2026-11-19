import { createHash, timingSafeEqual } from "node:crypto";

// Who may create an account on this instance (SIGNUPS, validated in
// src/lib/env.ts and src/lib/env-check.mjs):
//
//   open    (default) anyone can sign up
//   invite  sign-up needs SIGNUP_INVITE_CODE, compared in constant time
//   closed  nobody can sign up; existing accounts keep working
//
// Read at request time, so an operator can change it without a rebuild. An
// unknown value counts as "closed": a typo must never open registration.

export type SignupMode = "open" | "invite" | "closed";

export const SIGNUPS_CLOSED_MESSAGE = "Sign-ups are closed on this instance.";
export const INVALID_INVITE_MESSAGE = "That invite code isn't valid.";

/** Minimum length of SIGNUP_INVITE_CODE (it is guessable otherwise). */
export const MIN_INVITE_CODE_LENGTH = 12;

type Env = Record<string, string | undefined>;

export function signupMode(env: Env = process.env): SignupMode {
  const value = (env.SIGNUPS ?? "").trim().toLowerCase();
  if (value === "" || value === "open") return "open";
  if (value === "invite") return "invite";
  return "closed";
}

/**
 * True when `code` is the instance's SIGNUP_INVITE_CODE. Compares SHA-256
 * digests with timingSafeEqual, so the time taken doesn't depend on how much of
 * the code matched or on its length. Never true without a configured code of
 * at least MIN_INVITE_CODE_LENGTH characters.
 */
export function inviteCodeMatches(code: string, env: Env = process.env): boolean {
  const expected = env.SIGNUP_INVITE_CODE ?? "";
  if (expected.length < MIN_INVITE_CODE_LENGTH) return false;
  const a = createHash("sha256").update(expected).digest();
  const b = createHash("sha256").update(code.trim()).digest();
  return timingSafeEqual(a, b);
}
