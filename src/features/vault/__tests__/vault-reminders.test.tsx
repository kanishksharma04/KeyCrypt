// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { VaultReminders } from "../vault-reminders";

// Node 26's own (unconfigured) localStorage global hides jsdom's, so give the
// page a plain in-memory Storage, as a browser would have.
function memoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    getItem: (key) => data.get(key) ?? null,
    key: (i) => [...data.keys()][i] ?? null,
    removeItem: (key) => void data.delete(key),
    setItem: (key, value) => void data.set(key, String(value)),
  };
}

beforeEach(() => vi.stubGlobal("localStorage", memoryStorage()));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("VaultReminders", () => {
  it("asks for a recovery key and an export, and links to Settings", () => {
    render(
      <VaultReminders
        userId="u1"
        reminders={{ recoveryKit: "missing", lastEncryptedExportAt: null }}
      />
    );
    expect(screen.getByText(/Your vault has no recovery key/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Create a recovery key" }).getAttribute("href")).toBe(
      "/vault/settings#recovery-heading"
    );
    expect(screen.getByText(/You haven't downloaded an encrypted export yet/)).toBeTruthy();
  });

  it("shows nothing when the recovery key is confirmed and an export is recent", () => {
    const { container } = render(
      <VaultReminders
        userId="u1"
        reminders={{ recoveryKit: "ok", lastEncryptedExportAt: new Date().toISOString() }}
      />
    );
    expect(container.textContent).toBe("");
  });

  it("dismissing the export reminder hides it, and it stays hidden next time", () => {
    const reminders = { recoveryKit: "ok" as const, lastEncryptedExportAt: null };
    render(<VaultReminders userId="u1" reminders={reminders} />);
    act(() => {
      fireEvent.click(
        screen.getByRole("button", { name: "Dismiss the export reminder for 90 days" })
      );
    });
    expect(screen.queryByText(/encrypted export/)).toBeNull();
    cleanup();
    render(<VaultReminders userId="u1" reminders={reminders} />);
    expect(screen.queryByText(/encrypted export/)).toBeNull();
    // Another user in the same browser still sees it.
    cleanup();
    render(<VaultReminders userId="u2" reminders={reminders} />);
    expect(screen.getByText(/You haven't downloaded an encrypted export yet/)).toBeTruthy();
  });
});
