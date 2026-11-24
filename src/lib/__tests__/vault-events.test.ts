import { describe, expect, it, vi } from "vitest";
import {
  announceVaultKeyRotated,
  onVaultKeyRotatedElsewhere,
  VAULT_EVENTS_CHANNEL,
} from "../vault-events";

describe("vault events between tabs", () => {
  it("other tabs hear about a rotation; the announcing tab doesn't lock itself", async () => {
    const onRotated = vi.fn();
    const stop = onVaultKeyRotatedElsewhere(onRotated);

    // Another tab (a different sender id) announces.
    const other = new BroadcastChannel(VAULT_EVENTS_CHANNEL);
    other.postMessage({ type: "vault-key-rotated", from: "another-tab" });
    await vi.waitFor(() => expect(onRotated).toHaveBeenCalledTimes(1));

    // This tab announces: its own listener ignores it.
    announceVaultKeyRotated();
    other.postMessage({ type: "something-else", from: "another-tab" });
    await new Promise((r) => setTimeout(r, 50));
    expect(onRotated).toHaveBeenCalledTimes(1);

    other.close();
    stop();
  });

  it("carries no key material", async () => {
    const listener = new BroadcastChannel(VAULT_EVENTS_CHANNEL);
    const received = new Promise<unknown>((resolve) => {
      listener.onmessage = (e) => resolve(e.data);
    });
    announceVaultKeyRotated();
    const data = (await received) as Record<string, unknown>;
    expect(Object.keys(data).sort()).toEqual(["from", "type"]);
    listener.close();
  });
});
