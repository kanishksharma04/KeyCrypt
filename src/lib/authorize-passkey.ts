import { CredentialsSignin, type User } from "next-auth";
import { db } from "@/lib/db";
import { AccountDisabledError } from "@/lib/authorize-credentials";
import { getClientIp } from "@/lib/client-ip";
import { rateLimiters } from "@/lib/rate-limit";
import { verifySignIn } from "@/lib/webauthn";
import { authenticationResponseSchema, passkeySignInCredentials } from "@/schemas/server";

// Passkey sign-in, used by the "passkey" Credentials provider in src/lib/auth.ts
// (its own module so integration tests can call it). The passkey signs a
// single-use challenge from startPasskeySignInAction; src/lib/webauthn.ts checks
// it. A passkey with user verification counts as both factors, so two-factor
// (TOTP) isn't asked for on top. The vault stays locked: sign-in never
// unlocks it (that is the separate, opt-in PRF unlock).

export class PasskeyInvalidError extends CredentialsSignin {
  code = "PASSKEY_INVALID" as const;
}

export class PasskeyRateLimitedError extends CredentialsSignin {
  code = "RATE_LIMITED" as const;
}

export async function authorizePasskey(
  credentials: unknown,
  request: Request
): Promise<User | null> {
  const parsed = passkeySignInCredentials.safeParse(credentials);
  if (!parsed.success) throw new PasskeyInvalidError();

  if (await rateLimiters.passkey(getClientIp(request.headers))) throw new PasskeyRateLimitedError();

  let json: unknown;
  try {
    json = JSON.parse(parsed.data.response);
  } catch {
    throw new PasskeyInvalidError();
  }
  const response = authenticationResponseSchema.safeParse(json);
  if (!response.success) throw new PasskeyInvalidError();

  const result = await verifySignIn(parsed.data.challengeId, response.data);
  if (!result) throw new PasskeyInvalidError();

  const user = await db.user.findUnique({
    where: { id: result.userId },
    select: {
      id: true,
      email: true,
      name: true,
      tokenVersion: true,
      emailVerified: true,
      disabledAt: true,
    },
  });
  // Passkeys are added while signed in, so the email was verified then; check anyway.
  if (!user?.emailVerified) throw new PasskeyInvalidError();
  // An operator disabled the account (/admin).
  if (user.disabledAt) throw new AccountDisabledError();

  return { id: user.id, email: user.email, name: user.name, tokenVersion: user.tokenVersion };
}
