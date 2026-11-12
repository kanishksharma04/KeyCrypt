import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type AuthenticatorTransport,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
  type RegistrationResponseJSON,
} from "@simplewebauthn/server";
import { db } from "@/lib/db";

// Passkeys (WebAuthn) for signing in to the ACCOUNT. A passkey sign-in still
// leaves the vault locked; a passkey unlocks the vault only if the user enrolls
// it for that (WebAuthn PRF, src/features/vault/passkey-unlock.ts), which is
// done in the browser and never checked here.
//
// Signature checks are done by @simplewebauthn/server (pinned); this module only
// handles the relying party, single-use challenges and stored credentials.
// Challenges live in the database for CHALLENGE_TTL_MS and are deleted when
// used, so a response can't be replayed.

export const CHALLENGE_TTL_MS = 5 * 60 * 1000;
export const MAX_PASSKEYS = 10;
export const RP_NAME = "KeyCrypt";

type Purpose = "register" | "signin";

/**
 * The relying party, from NEXT_PUBLIC_APP_URL: the rpID is its host name and
 * responses must come from its exact origin. Passkeys made on one host don't
 * work on another (e.g. Vercel preview URLs).
 */
export function relyingParty(env: Record<string, string | undefined> = process.env) {
  const url = new URL(env.NEXT_PUBLIC_APP_URL || "http://localhost:3000");
  return { rpID: url.hostname, origin: url.origin, rpName: RP_NAME };
}

const b64url = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64url");
const fromB64url = (value: string) => new Uint8Array(Buffer.from(value, "base64url"));

function transportsOf(value: string | null): AuthenticatorTransport[] | undefined {
  if (!value) return undefined;
  return value.split(",").filter(Boolean) as AuthenticatorTransport[];
}

// ─── Challenges ──────────────────────────────────────────────────────────────

async function storeChallenge(
  purpose: Purpose,
  challenge: string,
  userId: string | null,
  now = new Date()
): Promise<string> {
  // Opportunistic clean-up: expired challenges are never needed again.
  await db.webAuthnChallenge.deleteMany({ where: { expiresAt: { lt: now } } });
  const { id } = await db.webAuthnChallenge.create({
    data: {
      purpose,
      challenge,
      userId,
      expiresAt: new Date(now.getTime() + CHALLENGE_TTL_MS),
    },
    select: { id: true },
  });
  return id;
}

/** Takes a challenge out of the store: valid once, before it expires. */
async function consumeChallenge(
  where: { id: string } | { userId: string },
  purpose: Purpose,
  now = new Date()
): Promise<string | null> {
  const row = await db.webAuthnChallenge.findFirst({
    where: { ...where, purpose },
    orderBy: { createdAt: "desc" },
  });
  if (!row) return null;
  // deleteMany + count: a concurrent second use of the same challenge loses.
  const { count } = await db.webAuthnChallenge.deleteMany({ where: { id: row.id } });
  if (count !== 1 || row.expiresAt <= now) return null;
  return row.challenge;
}

// ─── Registration (signed in) ────────────────────────────────────────────────

export async function registrationOptions(user: {
  id: string;
  email: string;
}): Promise<PublicKeyCredentialCreationOptionsJSON> {
  const { rpID, rpName } = relyingParty();
  const existing = await db.authenticator.findMany({
    where: { userId: user.id },
    select: { credentialID: true, transports: true },
  });
  const options = await generateRegistrationOptions({
    rpName,
    rpID,
    userName: user.email,
    userID: new TextEncoder().encode(user.id),
    attestationType: "none",
    excludeCredentials: existing.map((c) => ({
      id: c.credentialID,
      transports: transportsOf(c.transports),
    })),
    // Discoverable credentials (sign-in doesn't ask for an email first), with
    // user verification (PIN or biometrics): the passkey replaces a password.
    authenticatorSelection: { residentKey: "required", userVerification: "required" },
    // Enable the PRF extension now, so this passkey can later unlock the vault
    // (src/lib/crypto/prf.ts). Many security keys only support it if asked at creation.
    extensions: { prf: {} } as Parameters<typeof generateRegistrationOptions>[0]["extensions"],
  });
  await db.webAuthnChallenge.deleteMany({ where: { userId: user.id, purpose: "register" } });
  await storeChallenge("register", options.challenge, user.id);
  return options;
}

export type RegisteredPasskey = { credentialID: string };

/** Verifies a registration response and stores the passkey. Null when it doesn't verify. */
export async function finishRegistration(
  userId: string,
  response: RegistrationResponseJSON,
  name: string
): Promise<RegisteredPasskey | null> {
  const expectedChallenge = await consumeChallenge({ userId }, "register");
  if (!expectedChallenge) return null;
  const { rpID, origin } = relyingParty();

  let verification;
  try {
    verification = await verifyRegistrationResponse({
      response,
      expectedChallenge,
      expectedOrigin: origin,
      expectedRPID: rpID,
      requireUserVerification: true,
    });
  } catch {
    return null;
  }
  if (!verification.verified) return null;

  const { credential, credentialDeviceType, credentialBackedUp } = verification.registrationInfo;
  try {
    await db.authenticator.create({
      data: {
        credentialID: credential.id,
        userId,
        providerAccountId: credential.id,
        credentialPublicKey: b64url(credential.publicKey),
        counter: credential.counter,
        credentialDeviceType,
        credentialBackedUp,
        transports: credential.transports?.join(",") ?? null,
        name,
      },
    });
  } catch {
    return null; // the credential is already registered
  }
  return { credentialID: credential.id };
}

// ─── Sign-in (no session yet) ────────────────────────────────────────────────

export async function signInOptions(): Promise<{
  challengeId: string;
  options: PublicKeyCredentialRequestOptionsJSON;
}> {
  const { rpID } = relyingParty();
  // No allowCredentials: the browser offers the user's discoverable passkeys.
  const options = await generateAuthenticationOptions({ rpID, userVerification: "required" });
  const challengeId = await storeChallenge("signin", options.challenge, null);
  return { challengeId, options };
}

/**
 * Verifies a passkey sign-in: the challenge (single use), the origin and rpID,
 * user verification, the signature against the stored public key, and a
 * signature counter that must go up. Returns the user id, or null.
 */
export async function verifySignIn(
  challengeId: string,
  response: AuthenticationResponseJSON,
  now = new Date()
): Promise<{ userId: string; credentialID: string } | null> {
  const expectedChallenge = await consumeChallenge({ id: challengeId }, "signin", now);
  if (!expectedChallenge) return null;

  const stored = await db.authenticator.findUnique({ where: { credentialID: response.id } });
  if (!stored) return null;
  // A discoverable credential names its user: it must be the passkey's owner.
  const handle = response.response.userHandle;
  if (handle && Buffer.from(handle, "base64url").toString("utf8") !== stored.userId) return null;

  const { rpID, origin } = relyingParty();
  let verification;
  try {
    verification = await verifyAuthenticationResponse({
      response,
      expectedChallenge,
      expectedOrigin: origin,
      expectedRPID: rpID,
      requireUserVerification: true,
      credential: {
        id: stored.credentialID,
        publicKey: fromB64url(stored.credentialPublicKey),
        counter: stored.counter,
        transports: transportsOf(stored.transports),
      },
    });
  } catch {
    // Includes a signature counter that didn't go up (a possibly cloned key).
    return null;
  }
  if (!verification.verified) return null;

  await db.authenticator.update({
    where: { credentialID: stored.credentialID },
    data: { counter: verification.authenticationInfo.newCounter, lastUsedAt: now },
  });
  return { userId: stored.userId, credentialID: stored.credentialID };
}
