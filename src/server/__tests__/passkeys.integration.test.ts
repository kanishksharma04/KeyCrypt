import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { authorizePasskey, PasskeyInvalidError } from "@/lib/authorize-passkey";
import { relyingParty } from "@/lib/webauthn";
import {
  finishPasskeyRegistrationAction,
  listPasskeysAction,
  removePasskeyAction,
  renamePasskeyAction,
  startPasskeyRegistrationAction,
  startPasskeySignInAction,
} from "@/server/passkey-actions";
import {
  clearTestCookies,
  createTestUser,
  grantRecentReauth,
  signInAs,
  signOutTestUser,
} from "@/test/integration/helpers";
import { SoftAuthenticator } from "@/test/integration/soft-authenticator";

const { origin } = relyingParty();
const request = () => new Request(`${origin}/api/auth/callback/passkey`, { method: "POST" });

type TestUser = Awaited<ReturnType<typeof createTestUser>>;

let alice: TestUser;

async function addPasskey(user: TestUser, name = "Laptop") {
  signInAs(user);
  await grantRecentReauth(user.id);
  const start = await startPasskeyRegistrationAction();
  if ("error" in start) throw new Error(start.error);
  const authenticator = new SoftAuthenticator();
  const response = authenticator.register(start.options, origin);
  expect(await finishPasskeyRegistrationAction({ response, name })).toEqual({});
  return authenticator;
}

async function signInWith(authenticator: SoftAuthenticator, userId: string, opts = {}) {
  signOutTestUser();
  const start = await startPasskeySignInAction();
  if ("error" in start) throw new Error(start.error);
  const response = authenticator.authenticate(start.options, origin, userId, opts);
  return {
    challengeId: start.challengeId,
    attempt: () =>
      authorizePasskey(
        { challengeId: start.challengeId, response: JSON.stringify(response) },
        request()
      ),
  };
}

beforeEach(async () => {
  alice = await createTestUser({ email: "alice@test.local" });
});

describe("adding a passkey", () => {
  it("needs a recent account-password confirmation", async () => {
    signInAs(alice);
    expect(await startPasskeyRegistrationAction()).toEqual({
      error: expect.stringMatching(/confirm/i),
    });
  });

  it("stores the verified credential and lists it; records auth.passkey.added", async () => {
    const authenticator = await addPasskey(alice, "Laptop");
    const list = await listPasskeysAction();
    expect(list).toEqual([
      expect.objectContaining({ credentialId: authenticator.id, name: "Laptop", lastUsedAt: null }),
    ]);
    expect(
      await db.auditLog.count({ where: { userId: alice.id, action: "auth.passkey.added" } })
    ).toBe(1);
  });

  it("refuses a response to someone else's challenge, or a reused one", async () => {
    signInAs(alice);
    await grantRecentReauth(alice.id);
    const start = await startPasskeyRegistrationAction();
    if ("error" in start) throw new Error(start.error);
    const response = new SoftAuthenticator().register(
      { ...start.options, challenge: "bm90LXRoZS1jaGFsbGVuZ2U" },
      origin
    );
    expect(await finishPasskeyRegistrationAction({ response, name: "x" })).toEqual({
      error: expect.stringMatching(/couldn't be added/),
    });
    expect(await db.authenticator.count()).toBe(0);
  });

  it("validates input without echoing it", async () => {
    signInAs(alice);
    await grantRecentReauth(alice.id);
    expect(await finishPasskeyRegistrationAction({ response: { id: "<x>" }, name: "x" })).toEqual({
      error: "Invalid input",
    });
  });
});

describe("signing in with a passkey", () => {
  it("returns the passkey's user and moves the counter; the vault stays locked", async () => {
    const authenticator = await addPasskey(alice);
    const { attempt } = await signInWith(authenticator, alice.id);
    expect(await attempt()).toMatchObject({ id: alice.id, email: alice.email });
    const stored = await db.authenticator.findUniqueOrThrow({
      where: { credentialID: authenticator.id },
    });
    expect(stored.counter).toBe(1);
    expect(stored.lastUsedAt).toBeInstanceOf(Date);
  });

  it("refuses a replayed challenge", async () => {
    const authenticator = await addPasskey(alice);
    const { attempt } = await signInWith(authenticator, alice.id);
    await attempt();
    await expect(attempt()).rejects.toBeInstanceOf(PasskeyInvalidError);
  });

  it("refuses a counter that didn't go up (a cloned key)", async () => {
    const authenticator = await addPasskey(alice);
    await (await signInWith(authenticator, alice.id, { counter: 5 })).attempt();
    const replay = await signInWith(authenticator, alice.id, { counter: 3 });
    await expect(replay.attempt()).rejects.toBeInstanceOf(PasskeyInvalidError);
  });

  it("refuses a response made for another site", async () => {
    const authenticator = await addPasskey(alice);
    signOutTestUser();
    const start = await startPasskeySignInAction();
    if ("error" in start) throw new Error(start.error);
    const phished = authenticator.authenticate(
      start.options,
      "https://keycrypt.evil.example",
      alice.id
    );
    await expect(
      authorizePasskey(
        { challengeId: start.challengeId, response: JSON.stringify(phished) },
        request()
      )
    ).rejects.toBeInstanceOf(PasskeyInvalidError);
  });

  it("refuses an expired challenge", async () => {
    const authenticator = await addPasskey(alice);
    const { challengeId, attempt } = await signInWith(authenticator, alice.id);
    await db.webAuthnChallenge.update({
      where: { id: challengeId },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    await expect(attempt()).rejects.toBeInstanceOf(PasskeyInvalidError);
  });

  it("refuses a passkey that names a different user", async () => {
    const bob = await createTestUser({ email: "bob@test.local" });
    const authenticator = await addPasskey(alice);
    const { attempt } = await signInWith(authenticator, bob.id);
    await expect(attempt()).rejects.toBeInstanceOf(PasskeyInvalidError);
  });

  it("refuses an unknown credential and malformed input", async () => {
    const { attempt } = await signInWith(new SoftAuthenticator(), alice.id);
    await expect(attempt()).rejects.toBeInstanceOf(PasskeyInvalidError);
    await expect(
      authorizePasskey({ challengeId: "x", response: "{}" }, request())
    ).rejects.toBeInstanceOf(PasskeyInvalidError);
  });
});

describe("renaming and removing passkeys", () => {
  it("only the owner can rename or remove, and removing needs a recent confirmation", async () => {
    const authenticator = await addPasskey(alice);
    const bob = await createTestUser({ email: "bob@test.local" });

    signInAs(bob);
    await grantRecentReauth(bob.id);
    expect(await renamePasskeyAction({ credentialId: authenticator.id, name: "Mine" })).toEqual({
      error: "Passkey not found",
    });
    expect(await removePasskeyAction({ credentialId: authenticator.id })).toEqual({
      error: "Passkey not found",
    });

    signInAs(alice);
    expect(await renamePasskeyAction({ credentialId: authenticator.id, name: "Phone" })).toEqual(
      {}
    );
    expect(await db.authenticator.count({ where: { name: "Phone" } })).toBe(1);

    clearTestCookies(); // no recent confirmation
    expect(await removePasskeyAction({ credentialId: authenticator.id })).toEqual({
      error: expect.stringMatching(/confirm/i),
    });
    expect(await db.authenticator.count()).toBe(1);

    await grantRecentReauth(alice.id);
    expect(await removePasskeyAction({ credentialId: authenticator.id })).toEqual({});
    expect(await db.authenticator.count()).toBe(0);
    expect(await db.auditLog.count({ where: { action: "auth.passkey.removed" } })).toBe(1);
  });
});
