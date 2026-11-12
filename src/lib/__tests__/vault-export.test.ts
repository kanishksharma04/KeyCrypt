import { describe, expect, it } from "vitest";
import type { DecryptedVaultItem } from "@/types/vault";
import {
  BITWARDEN_CSV_COLUMNS,
  buildExportPayload,
  exportFilename,
  toBitwardenCsv,
} from "../vault-export";

const T = { createdAt: "2026-10-01T00:00:00.000Z", updatedAt: "2026-10-02T00:00:00.000Z" };
const ITEMS: DecryptedVaultItem[] = [
  {
    ...T,
    id: "c1",
    type: "LOGIN",
    name: "GitHub, Inc.",
    favorite: true,
    secret: { username: "octocat", password: 'pa"ss', url: "https://github.com", notes: "a\nb" },
  },
  {
    ...T,
    id: "c2",
    type: "SECURE_NOTE",
    name: "Codes",
    favorite: false,
    secret: { content: "1234" },
  },
  {
    ...T,
    id: "c3",
    type: "API_KEY",
    name: "Stripe",
    favorite: false,
    secret: { key: "sk_123", description: "billing", notes: "" },
  },
  {
    ...T,
    id: "c4",
    type: "WIFI_PASSWORD",
    name: "Home",
    favorite: false,
    secret: { ssid: "Net", password: "wifipw", securityType: "WPA3", notes: "router" },
  },
];

/** Minimal RFC 4180 parser for checking the output. */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') {
        quoted = false;
      } else {
        field += c;
      }
    } else if (c === '"') {
      quoted = true;
    } else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\r" && text[i + 1] === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      i++;
    } else {
      field += c;
    }
  }
  return rows;
}

describe("toBitwardenCsv", () => {
  const rows = parseCsv(toBitwardenCsv(ITEMS));
  const header = rows[0]!;
  const byName = (name: string) => {
    const r = rows.find((row) => row[header.indexOf("name")] === name)!;
    return Object.fromEntries(header.map((h, i) => [h, r[i]]));
  };

  it("uses Bitwarden's column order", () => {
    expect(header).toEqual([...BITWARDEN_CSV_COLUMNS]);
    expect(rows).toHaveLength(1 + ITEMS.length);
  });

  it("maps logins to login rows, escaping commas, quotes and newlines", () => {
    expect(byName("GitHub, Inc.")).toMatchObject({
      type: "login",
      favorite: "1",
      login_username: "octocat",
      login_password: 'pa"ss',
      login_uri: "https://github.com",
      notes: "a\nb",
      reprompt: "0",
    });
  });

  it("maps notes, API keys and WiFi to note rows with custom fields", () => {
    expect(byName("Codes")).toMatchObject({ type: "note", notes: "1234", favorite: "" });
    expect(byName("Stripe")).toMatchObject({
      type: "note",
      fields: "API key: sk_123\nDescription: billing",
    });
    expect(byName("Home")).toMatchObject({
      type: "note",
      notes: "router",
      fields: "SSID: Net\nPassword: wifipw\nSecurity: WPA3",
    });
  });
});

describe("toBitwardenCsv: folders", () => {
  it("fills the folder column, and the folder survives a re-import", async () => {
    const { parseImportFile } = await import("@/features/vault/import");
    const folderId = "0b7f3c1e-2a4d-4e8f-9a1b-3c5d7e9f1a2b";
    const csv = toBitwardenCsv(
      ITEMS.map((i, n) => (n < 2 ? { ...i, folderId } : i)),
      new Map([[folderId, "Work, personal"]])
    );
    const rows = parseCsv(csv);
    const col = rows[0]!.indexOf("folder");
    expect(rows.slice(1).map((r) => r[col])).toEqual(["Work, personal", "Work, personal", "", ""]);

    const { items } = await parseImportFile("bitwarden-csv", csv);
    expect(items.map((i) => i.folder)).toEqual([
      "Work, personal",
      "Work, personal",
      undefined,
      undefined,
    ]);
  });
});

describe("toBitwardenCsv: authenticator codes", () => {
  it("exports a login's TOTP link and an authenticator as a login with login_totp, and both re-import", async () => {
    const { parseImportFile } = await import("@/features/vault/import");
    const uri =
      "otpauth://totp/GitHub:octocat?issuer=GitHub&secret=JBSWY3DPEHPK3PXP&algorithm=SHA1&digits=6&period=30";
    const csv = toBitwardenCsv([
      {
        ...T,
        id: "o1",
        type: "LOGIN",
        name: "GitHub",
        favorite: false,
        secret: {
          username: "octocat",
          password: "pw",
          url: "https://github.com",
          notes: "",
          totp: uri,
        },
      },
      {
        ...T,
        id: "o2",
        type: "OTP_SECRET",
        name: "Bank 2FA",
        favorite: false,
        secret: {
          secret: "HXDMVJECJJWSRB3HWIZR4IFUGFTMXBOZ",
          issuer: "Bank",
          account: "jo",
          algorithm: "SHA256",
          digits: 8,
          period: 60,
          notes: "n",
        },
      },
    ]);
    expect(csv).toContain(uri);
    expect(csv).toContain("secret=HXDMVJECJJWSRB3HWIZR4IFUGFTMXBOZ");

    const { items } = await parseImportFile("bitwarden-csv", csv);
    expect(items[0]).toMatchObject({ type: "LOGIN", secret: { totp: uri } });
    // An authenticator with an account comes back as a login holding the key.
    expect(items[1]).toMatchObject({
      type: "LOGIN",
      name: "Bank 2FA",
      secret: { username: "jo", notes: "n" },
    });
    expect((items[1]?.secret as { totp?: string }).totp).toContain("algorithm=SHA256");
  });
});

describe("buildExportPayload", () => {
  it("keeps every item's content but drops server ids", () => {
    const payload = buildExportPayload(ITEMS, new Map(), new Date("2026-10-31T22:16:00Z"));
    expect(payload.exportedAt).toBe("2026-10-31T22:16:00.000Z");
    expect(payload.items).toHaveLength(4);
    expect(payload.items[0]).toEqual({
      type: "LOGIN",
      name: "GitHub, Inc.",
      favorite: true,
      folder: "",
      ...T,
      secret: ITEMS[0]!.secret,
    });
    expect(JSON.stringify(payload)).not.toContain('"id"');
  });

  it("names each item's folder instead of its folder id", () => {
    const folderId = "0b7f3c1e-2a4d-4e8f-9a1b-3c5d7e9f1a2b";
    const items = ITEMS.map((i, n) => (n === 0 ? { ...i, folderId } : i));
    // An id with no known name (shouldn't happen) is exported without a folder.
    const orphan = { ...ITEMS[1]!, folderId: "ffffffff-ffff-4fff-bfff-ffffffffffff" };
    const payload = buildExportPayload([...items, orphan], new Map([[folderId, "Work"]]));
    expect(payload.items.map((i) => i.folder)).toEqual(["Work", "", "", "", ""]);
    expect(JSON.stringify(payload)).not.toContain(folderId);
  });
});

describe("exportFilename", () => {
  it("dates the file and picks the extension", () => {
    const d = new Date("2026-10-31T22:16:00Z");
    expect(exportFilename("encrypted-json", d)).toBe("keycrypt-export-2026-10-31.json");
    expect(exportFilename("csv", d)).toBe("keycrypt-export-2026-10-31.csv");
  });
});

describe("password history in exports", () => {
  const HISTORY = [
    { password: "older-secret-1", changedAt: "2026-11-01T09:30:00.000Z" },
    { password: "older-secret-2", changedAt: "2026-06-15T18:05:00.000Z" },
  ];
  const withHistory: DecryptedVaultItem[] = ITEMS.map((item) =>
    item.type === "LOGIN" ? { ...item, secret: { ...item.secret, passwordHistory: HISTORY } } : item
  );

  it("round-trips through the encrypted export and a KeyCrypt import", async () => {
    const { encryptExport } = await import("@/lib/crypto");
    const { parseImportFile } = await import("@/features/vault/import");
    const file = await encryptExport(buildExportPayload(withHistory, new Map()), "export-pw-123", {
      memoryKiB: 8_192,
      iterations: 1,
      parallelism: 1,
      hashLength: 32,
    });
    const { items } = await parseImportFile(
      "keycrypt-export",
      JSON.stringify(file),
      "export-pw-123"
    );
    const login = items.find((i) => i.type === "LOGIN");
    expect(login?.secret).toMatchObject({ password: 'pa"ss', passwordHistory: HISTORY });
  });

  it("leaves earlier passwords out of the plain CSV", () => {
    const csv = toBitwardenCsv(withHistory);
    expect(csv).toContain("pa");
    for (const { password } of HISTORY) expect(csv).not.toContain(password);
  });
});

describe("SSH keys, payment cards and identities", () => {
  const PUB =
    "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIHsWSZklbBUMUnxGPjDjMlwUAH4sX1kffb1/9Y5fv0bJ test@keycrypt";
  const NEW_ITEMS: DecryptedVaultItem[] = [
    {
      ...T,
      id: "c10",
      type: "SSH_KEY",
      name: "Work laptop",
      favorite: false,
      secret: {
        privateKey:
          "-----BEGIN OPENSSH PRIVATE KEY-----\nAAAA\nBBBB\n-----END OPENSSH PRIVATE KEY-----",
        publicKey: PUB,
        fingerprint: "SHA256:BZs87rCBW24P5wETnuzfGAve7N+V4TxbUAU9Ler+f4U",
        passphrase: "ssh-pass",
        notes: "laptop key",
      },
    },
    {
      ...T,
      id: "c11",
      type: "PAYMENT_CARD",
      name: "Visa",
      favorite: true,
      secret: {
        cardholder: "Jane Doe",
        number: "4242 4242 4242 4242",
        expiry: "04/29",
        cvv: "987",
        brand: "Visa",
        notes: "",
      },
    },
    {
      ...T,
      id: "c12",
      type: "IDENTITY",
      name: "Personal",
      favorite: false,
      secret: {
        fullName: "Jane Doe",
        email: "jane@example.test",
        phone: "+44 20 7946 0000",
        address1: "1 High Street",
        address2: "",
        city: "London",
        region: "",
        postalCode: "N1 9GU",
        country: "United Kingdom",
        notes: "home",
      },
    },
  ];

  it("exports them to CSV as notes with custom fields, and they re-import as the same types", async () => {
    const { parseImportFile } = await import("@/features/vault/import");
    const csv = toBitwardenCsv(NEW_ITEMS);
    const rows = parseCsv(csv).slice(1);
    expect(rows.map((r) => r[2])).toEqual(["note", "note", "note"]);

    const { items, skipped } = await parseImportFile("bitwarden-csv", csv);
    expect(skipped).toEqual([]);
    expect(items.map((i) => i.type)).toEqual(["SSH_KEY", "PAYMENT_CARD", "IDENTITY"]);
    const [ssh, card, identity] = items;
    expect(ssh?.secret).toMatchObject({
      privateKey: (NEW_ITEMS[0]?.secret as { privateKey: string }).privateKey,
      publicKey: PUB,
      passphrase: "ssh-pass",
      notes: "laptop key",
    });
    expect(card?.secret).toEqual(NEW_ITEMS[1]?.secret);
    expect(identity?.secret).toEqual(NEW_ITEMS[2]?.secret);
  });

  it("round-trip through the encrypted export and a KeyCrypt import", async () => {
    const { encryptExport } = await import("@/lib/crypto");
    const { parseImportFile } = await import("@/features/vault/import");
    const file = await encryptExport(buildExportPayload(NEW_ITEMS), "export-pw-123", {
      memoryKiB: 8_192,
      iterations: 1,
      parallelism: 1,
      hashLength: 32,
    });
    const { items } = await parseImportFile(
      "keycrypt-export",
      JSON.stringify(file),
      "export-pw-123"
    );
    expect(items.map((i) => i.type)).toEqual(["SSH_KEY", "PAYMENT_CARD", "IDENTITY"]);
    expect(items[1]?.secret).toEqual(NEW_ITEMS[1]?.secret);
    expect(items[2]?.secret).toEqual(NEW_ITEMS[2]?.secret);
    // The fingerprint is recomputed when sealing, never trusted from the file.
    expect(items[0]?.secret).toMatchObject({ publicKey: PUB, fingerprint: "" });
  });
});
