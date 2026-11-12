"use server";

import type { PublicKeyCredentialCreationOptionsJSON } from "@simplewebauthn/server";
import type { PublicKeyCredentialRequestOptionsJSON } from "@simplewebauthn/server";
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { logAudit } from "@/lib/audit";
import { getClientIp } from "@/lib/client-ip";
import { rateLimiters } from "@/lib/rate-limit";
import { requireRecentReauth } from "@/lib/reauth";
import {
  finishRegistration,
  MAX_PASSKEYS,
  registrationOptions,
  signInOptions,
} from "@/lib/webauthn";
import {
  finishPasskeyRegistrationInput,
  INVALID_INPUT,
  passkeyIdInput,
  renamePasskeyInput,
} from "@/schemas/server";

// Passkeys for signing in to the account (Settings → Passkeys, and the sign-in
// page). Adding or removing one needs a recent account-password confirmation.
// Signing in with a passkey never unlocks the vault; that needs a separate
// PRF enrollment (src/server/vault-unlock-key-actions.ts).

export interface PasskeyRow {
  credentialId: string;
  name: string;
  createdAt: string;
  lastUsedAt: string | null;
  backedUp: boolean;
}

export async function listPasskeysAction(): Promise<PasskeyRow[] | { error: string }> {
  const session = await auth();
  if (!session) return { error: "Not authenticated" };
  const rows = await db.authenticator.findMany({
    where: { userId: session.user.id },
    select: {
      credentialID: true,
      name: true,
      createdAt: true,
      lastUsedAt: true,
      credentialBackedUp: true,
    },
    orderBy: { createdAt: "asc" },
  });
  return rows.map((r) => ({
    credentialId: r.credentialID,
    name: r.name,
    createdAt: r.createdAt.toISOString(),
    lastUsedAt: r.lastUsedAt?.toISOString() ?? null,
    backedUp: r.credentialBackedUp,
  }));
}

/** Step 1 of adding a passkey: options for navigator.credentials.create(). */
export async function startPasskeyRegistrationAction(): Promise<
  { options: PublicKeyCredentialCreationOptionsJSON } | { error: string }
> {
  const session = await auth();
  if (!session) return { error: "Not authenticated" };
  const userId = session.user.id;

  const reauth = await requireRecentReauth(userId);
  if (!reauth.ok) return { error: reauth.error };

  const user = await db.user.findUnique({
    where: { id: userId },
    select: { id: true, email: true },
  });
  if (!user) return { error: "Not authenticated" };
  if ((await db.authenticator.count({ where: { userId } })) >= MAX_PASSKEYS) {
    return { error: `You can have up to ${MAX_PASSKEYS} passkeys.` };
  }
  return { options: await registrationOptions(user) };
}

/** Step 2: verify the new passkey and store it. */
export async function finishPasskeyRegistrationAction(input: {
  response: unknown;
  name: string;
}): Promise<{ error?: string }> {
  const parsed = finishPasskeyRegistrationInput.safeParse(input);
  if (!parsed.success) return { error: INVALID_INPUT };

  const session = await auth();
  if (!session) return { error: "Not authenticated" };
  const userId = session.user.id;

  const reauth = await requireRecentReauth(userId);
  if (!reauth.ok) return { error: reauth.error };

  const added = await finishRegistration(userId, parsed.data.response, parsed.data.name);
  if (!added) return { error: "That passkey couldn't be added. Please try again." };

  await logAudit(userId, "auth.passkey.added");
  revalidatePath("/vault/settings");
  return {};
}

export async function renamePasskeyAction(input: {
  credentialId: string;
  name: string;
}): Promise<{ error?: string }> {
  const parsed = renamePasskeyInput.safeParse(input);
  if (!parsed.success) return { error: INVALID_INPUT };

  const session = await auth();
  if (!session) return { error: "Not authenticated" };

  // userId in WHERE prevents IDOR
  const { count } = await db.authenticator.updateMany({
    where: { credentialID: parsed.data.credentialId, userId: session.user.id },
    data: { name: parsed.data.name },
  });
  if (count === 0) return { error: "Passkey not found" };
  revalidatePath("/vault/settings");
  return {};
}

export async function removePasskeyAction(input: {
  credentialId: string;
}): Promise<{ error?: string }> {
  const parsed = passkeyIdInput.safeParse(input);
  if (!parsed.success) return { error: INVALID_INPUT };

  const session = await auth();
  if (!session) return { error: "Not authenticated" };
  const userId = session.user.id;

  const reauth = await requireRecentReauth(userId);
  if (!reauth.ok) return { error: reauth.error };

  // userId in WHERE prevents IDOR
  const { count } = await db.authenticator.deleteMany({
    where: { credentialID: parsed.data.credentialId, userId },
  });
  if (count === 0) return { error: "Passkey not found" };

  await logAudit(userId, "auth.passkey.removed");
  revalidatePath("/vault/settings");
  return {};
}

/**
 * Sign-in step 1 (no session): a single-use challenge for the browser's
 * passkey prompt. Step 2 is signIn("passkey", …) (src/lib/authorize-passkey.ts).
 */
export async function startPasskeySignInAction(): Promise<
  { challengeId: string; options: PublicKeyCredentialRequestOptionsJSON } | { error: string }
> {
  const ip = getClientIp(await headers());
  if (await rateLimiters.passkey(ip)) return { error: "Too many attempts. Try again later." };
  return signInOptions();
}
