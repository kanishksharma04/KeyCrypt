// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ComponentType } from "react";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  clearVaultKey,
  decryptItem,
  deriveVaultKey,
  generateSalt,
  itemAad,
  setVaultKey,
} from "@/lib/crypto";
import { VaultUserProvider } from "@/providers/vault-user-provider";
import { LoginItemDialog } from "../login-item-dialog";
import { SecureNoteDialog } from "../secure-note-dialog";
import { ApiKeyDialog } from "../api-key-dialog";
import { WifiPasswordDialog } from "../wifi-password-dialog";
import { OtpSecretDialog } from "../otp-secret-dialog";
import { SshKeyDialog } from "../ssh-key-dialog";
import { PaymentCardDialog } from "../payment-card-dialog";
import { IdentityDialog } from "../identity-dialog";

const USER_ID = "cuser000000000000000000001";
// A throwaway key's public half (ssh-keygen -t ed25519).
const SSH_PUBLIC_KEY =
  "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIHsWSZklbBUMUnxGPjDjMlwUAH4sX1kffb1/9Y5fv0bJ test@keycrypt";
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const createVaultItemAction = vi.fn();
// Writes send the vault manifest (vault-writes.ts): a vault without one yet.
vi.mock("@/server/vault-actions", () => ({
  getVaultManifestAction: async () => ({ ciphertext: null, iv: null, counter: 0 }),
  getVaultStateAction: async () => ({ items: [], folders: [] }),
  initVaultManifestAction: async () => ({}),
}));
vi.mock("@/server/folder-actions", () => ({
  createFolderAction: vi.fn(),
  deleteFolderAction: vi.fn(),
  moveItemToFolderAction: vi.fn(),
  getFoldersAction: vi.fn(),
  renameFolderAction: vi.fn(),
}));

vi.mock("@/server/vault-item-actions", () => ({
  createVaultItemAction: (...args: unknown[]) => createVaultItemAction(...args),
  updateVaultItemAction: vi.fn(),
}));

interface DialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mode: "create" | "edit";
}

interface Case {
  type: string;
  Dialog: ComponentType<DialogProps>;
  nameField: string;
  name: string;
  /** Field id → value typed into it. */
  fields: Record<string, string>;
  /** What the encrypted payload must decrypt to. */
  secret: Record<string, unknown>;
  /** Plaintext values that must never appear in the action's arguments. */
  sensitive: string[];
}

const CASES: Case[] = [
  {
    type: "LOGIN",
    Dialog: LoginItemDialog,
    nameField: "item-name",
    name: "GitHub",
    fields: {
      "item-username": "octocat-user",
      "item-password": "Pl41ntext-L0gin-Secret!",
      "item-url": "https://github.example/login",
      "item-notes": "login-notes-secret",
    },
    secret: {
      username: "octocat-user",
      password: "Pl41ntext-L0gin-Secret!",
      url: "https://github.example/login",
      notes: "login-notes-secret",
    },
    sensitive: ["Pl41ntext-L0gin-Secret!", "octocat-user", "login-notes-secret"],
  },
  {
    type: "SECURE_NOTE",
    Dialog: SecureNoteDialog,
    nameField: "note-name",
    name: "Recovery codes",
    fields: { "note-content": "pl41ntext-recovery-code-777" },
    secret: { content: "pl41ntext-recovery-code-777" },
    sensitive: ["pl41ntext-recovery-code-777"],
  },
  {
    type: "API_KEY",
    Dialog: ApiKeyDialog,
    nameField: "ak-name",
    name: "Stripe",
    fields: {
      "ak-key": "sk_live_pl41ntext_api_key",
      "ak-description": "billing-desc-secret",
      "ak-notes": "api-notes-secret",
    },
    secret: {
      key: "sk_live_pl41ntext_api_key",
      description: "billing-desc-secret",
      notes: "api-notes-secret",
    },
    sensitive: ["sk_live_pl41ntext_api_key", "billing-desc-secret", "api-notes-secret"],
  },
  {
    type: "WIFI_PASSWORD",
    Dialog: WifiPasswordDialog,
    nameField: "wifi-name",
    name: "Home WiFi",
    fields: {
      "wifi-ssid": "Pl41ntext-SSID",
      "wifi-password": "Pl41ntext-W1fi-Pass",
      "wifi-notes": "wifi-notes-secret",
    },
    secret: {
      ssid: "Pl41ntext-SSID",
      password: "Pl41ntext-W1fi-Pass",
      securityType: "WPA2",
      notes: "wifi-notes-secret",
    },
    sensitive: ["Pl41ntext-W1fi-Pass", "Pl41ntext-SSID", "wifi-notes-secret"],
  },
  {
    type: "OTP_SECRET",
    Dialog: OtpSecretDialog,
    nameField: "otp-name",
    name: "Bank 2FA",
    fields: {
      "otp-secret": "hxdm vjec jjws rb3h wizr 4ifu gftm xboz",
      "otp-issuer": "Pl41ntext-Bank",
      "otp-account": "pl41ntext@acct.test",
      "otp-notes": "otp-notes-secret",
    },
    secret: {
      secret: "HXDMVJECJJWSRB3HWIZR4IFUGFTMXBOZ",
      issuer: "Pl41ntext-Bank",
      account: "pl41ntext@acct.test",
      algorithm: "SHA1",
      digits: 6,
      period: 30,
      notes: "otp-notes-secret",
    },
    sensitive: [
      "HXDMVJECJJWSRB3HWIZR4IFUGFTMXBOZ",
      "hxdm vjec",
      "Pl41ntext-Bank",
      "otp-notes-secret",
    ],
  },
  {
    type: "LOGIN",
    Dialog: LoginItemDialog,
    nameField: "item-name",
    name: "GitLab",
    fields: {
      "item-username": "dev-user",
      "item-password": "Pl41ntext-Pw-2!",
      "item-totp": "otpauth://totp/GitLab:dev?secret=JBSWY3DPEHPK3PXP&issuer=GitLab&digits=8",
    },
    secret: {
      username: "dev-user",
      password: "Pl41ntext-Pw-2!",
      url: "",
      notes: "",
      totp: "otpauth://totp/GitLab:dev?issuer=GitLab&secret=JBSWY3DPEHPK3PXP&algorithm=SHA1&digits=8&period=30",
    },
    sensitive: ["Pl41ntext-Pw-2!", "JBSWY3DPEHPK3PXP"],
  },
  {
    type: "SSH_KEY",
    Dialog: SshKeyDialog,
    nameField: "ssh-name",
    name: "Work laptop",
    fields: {
      "ssh-private-key": "pl41ntext-private-key-material",
      "ssh-public-key": SSH_PUBLIC_KEY,
      "ssh-passphrase": "Pl41ntext-SSH-Passphrase",
      "ssh-notes": "ssh-notes-secret",
    },
    secret: {
      privateKey: "pl41ntext-private-key-material",
      publicKey: SSH_PUBLIC_KEY,
      // Computed in the browser (matches `ssh-keygen -lf`).
      fingerprint: "SHA256:BZs87rCBW24P5wETnuzfGAve7N+V4TxbUAU9Ler+f4U",
      passphrase: "Pl41ntext-SSH-Passphrase",
      notes: "ssh-notes-secret",
    },
    sensitive: ["pl41ntext-private-key-material", "Pl41ntext-SSH-Passphrase", "ssh-notes-secret"],
  },
  {
    type: "PAYMENT_CARD",
    Dialog: PaymentCardDialog,
    nameField: "card-name",
    name: "Personal Visa",
    fields: {
      "card-cardholder": "Pl41ntext Cardholder",
      "card-number": "4242 4242 4242 4242",
      "card-expiry": "4/2029",
      "card-cvv": "987",
      "card-notes": "card-notes-secret",
    },
    secret: {
      cardholder: "Pl41ntext Cardholder",
      number: "4242 4242 4242 4242",
      expiry: "04/29", // normalised
      cvv: "987",
      brand: "Visa", // derived from the number
      notes: "card-notes-secret",
    },
    sensitive: ["4242 4242", "4242424242424242", "Pl41ntext Cardholder", "card-notes-secret"],
  },
  {
    type: "IDENTITY",
    Dialog: IdentityDialog,
    nameField: "identity-name",
    name: "Personal",
    fields: {
      "identity-full-name": "Pl41ntext Person",
      "identity-email": "pl41ntext@person.test",
      "identity-phone": "+44 20 7946 0000",
      "identity-address1": "1 Pl41ntext Street",
      "identity-city": "London",
      "identity-postal-code": "N1 9GU",
      "identity-country": "United Kingdom",
    },
    secret: {
      fullName: "Pl41ntext Person",
      email: "pl41ntext@person.test",
      phone: "+44 20 7946 0000",
      address1: "1 Pl41ntext Street",
      address2: "",
      city: "London",
      region: "",
      postalCode: "N1 9GU",
      country: "United Kingdom",
      notes: "",
    },
    sensitive: ["Pl41ntext Person", "pl41ntext@person.test", "1 Pl41ntext Street"],
  },
];

let key: CryptoKey;

beforeEach(async () => {
  key = await deriveVaultKey("test-master", generateSalt(), 1_000);
  setVaultKey(key);
  createVaultItemAction.mockReset();
  createVaultItemAction.mockResolvedValue({ id: "cnewitem0000000000000000" });
});

afterEach(() => {
  cleanup();
  clearVaultKey();
});

const field = (id: string) => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`field #${id} not found`);
  return el;
};

describe("authenticator key validation", () => {
  it("rejects a value that isn't a base32 key or otpauth:// link", async () => {
    render(
      <VaultUserProvider userId={USER_ID}>
        <OtpSecretDialog open onOpenChange={vi.fn()} mode="create" />
      </VaultUserProvider>
    );
    const user = userEvent.setup();
    await user.type(field("otp-name"), "Broken");
    await user.type(field("otp-secret"), "not a key!");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Enter a base32 key or an otpauth:// link")).toBeTruthy();
    expect(createVaultItemAction).not.toHaveBeenCalled();
  });
});

describe("SSH key dialog", () => {
  function renderSsh() {
    render(
      <VaultUserProvider userId={USER_ID}>
        <SshKeyDialog open onOpenChange={vi.fn()} mode="create" />
      </VaultUserProvider>
    );
    return userEvent.setup();
  }

  it("shows the fingerprint as the public key is pasted", async () => {
    const user = renderSsh();
    await user.click(field("ssh-public-key"));
    await user.paste(SSH_PUBLIC_KEY);
    expect(
      await screen.findByText(/SHA256:BZs87rCBW24P5wETnuzfGAve7N\+V4TxbUAU9Ler\+f4U/)
    ).toBeTruthy();
  });

  it("refuses a public key it can't read, and an empty key", async () => {
    const user = renderSsh();
    await user.type(field("ssh-name"), "Broken");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Add a private key or a public key")).toBeTruthy();

    await user.type(field("ssh-public-key"), "ssh-ed25519 not-a-key");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText(/Not an SSH public key/)).toBeTruthy();
    expect(createVaultItemAction).not.toHaveBeenCalled();
  });
});

describe("payment card dialog", () => {
  it("rejects an expiry that isn't a month", async () => {
    render(
      <VaultUserProvider userId={USER_ID}>
        <PaymentCardDialog open onOpenChange={vi.fn()} mode="create" />
      </VaultUserProvider>
    );
    const user = userEvent.setup();
    await user.type(field("card-name"), "Card");
    await user.type(field("card-expiry"), "13/29");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Use MM/YY")).toBeTruthy();
    expect(createVaultItemAction).not.toHaveBeenCalled();
  });
});

describe.each(CASES)(
  "$type dialog ($name)",
  ({ type, Dialog, nameField, name, fields, secret, sensitive }) => {
    function renderDialog() {
      const onOpenChange = vi.fn();
      render(
        <VaultUserProvider userId={USER_ID}>
          <Dialog open onOpenChange={onOpenChange} mode="create" />
        </VaultUserProvider>
      );
      return { user: userEvent.setup(), onOpenChange };
    }

    it("requires a name and does not call the action without one", async () => {
      const { user } = renderDialog();
      await user.click(screen.getByRole("button", { name: "Save" }));

      expect(await screen.findByText("Name is required")).toBeTruthy();
      expect(createVaultItemAction).not.toHaveBeenCalled();
    });

    it("sends only ciphertext — never the plaintext secrets", async () => {
      const { user, onOpenChange } = renderDialog();
      await user.type(field(nameField), name);
      for (const [id, value] of Object.entries(fields)) await user.type(field(id), value);
      await user.click(screen.getByRole("button", { name: "Save" }));

      await vi.waitFor(() => expect(createVaultItemAction).toHaveBeenCalledTimes(1));
      const [args] = createVaultItemAction.mock.calls[0] as [Record<string, unknown>];

      // Exactly these fields reach the server: the name is encrypted too, and the
      // vault manifest (docs/adr/0003-vault-integrity.md) is ciphertext as well.
      expect(Object.keys(args).sort()).toEqual(["ciphertext", "id", "iv", "manifest", "type"]);
      expect(Object.keys(args.manifest as object).sort()).toEqual([
        "ciphertext",
        "expectedCounter",
        "iv",
      ]);
      expect(args).toMatchObject({ type });
      // The id is generated in the browser, before encryption.
      expect(args.id).toMatch(UUID_V4);

      const serialized = JSON.stringify(createVaultItemAction.mock.calls);
      for (const plaintext of [...sensitive, name]) expect(serialized).not.toContain(plaintext);

      // And the ciphertext really is the secret, encrypted under the vault key
      // and bound to this user, item id and type (AAD): only that row opens it.
      const payload = { ciphertext: args.ciphertext as string, iv: args.iv as string };
      const aad = itemAad({ userId: USER_ID, itemId: args.id as string, type });
      expect(await decryptItem(key, payload, aad)).toEqual({ name, secret });
      await expect(decryptItem(key, payload)).rejects.toThrow();
      await vi.waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    });
  }
);
