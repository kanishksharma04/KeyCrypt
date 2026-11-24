// Vault events shared between this browser's open KeyCrypt tabs
// (BroadcastChannel; same origin only, never leaves the browser).
//
// "vault-key-rotated": another tab replaced the vault key. Tabs still holding
// the old key lock, so they can't encrypt anything under a key that no longer
// unlocks the vault. Carries no key material.

export const VAULT_EVENTS_CHANNEL = "keycrypt-vault";

export type VaultEvent = { type: "vault-key-rotated"; from: string };

/** Identifies this tab, so it ignores its own announcements. Not a secret. */
const TAB_ID =
  typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : "tab";

function channel(): BroadcastChannel | null {
  return typeof BroadcastChannel === "undefined"
    ? null
    : new BroadcastChannel(VAULT_EVENTS_CHANNEL);
}

/** Tell the other tabs that the vault key was rotated. */
export function announceVaultKeyRotated(): void {
  const ch = channel();
  if (!ch) return;
  ch.postMessage({ type: "vault-key-rotated", from: TAB_ID } satisfies VaultEvent);
  ch.close();
}

/** Calls `onRotated` when ANOTHER tab rotates the key. Returns an unsubscribe function. */
export function onVaultKeyRotatedElsewhere(onRotated: () => void): () => void {
  const ch = channel();
  if (!ch) return () => {};
  ch.onmessage = (e: MessageEvent<unknown>) => {
    const event = e.data as Partial<VaultEvent> | null;
    if (event?.type === "vault-key-rotated" && event.from !== TAB_ID) onRotated();
  };
  return () => ch.close();
}
