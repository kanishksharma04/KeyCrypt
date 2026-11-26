import { cell, parseCsv, requireColumns } from "./csv";
import {
  fieldLines,
  flattenFields,
  ImportCollector,
  itemName,
  joinNotes,
  loginOrNote,
  noteOrTypedItem,
  parseFieldLines,
  paymentCard,
  str,
  truthy,
} from "./normalize";
import { BitwardenExportError, decryptBitwardenExport } from "@/lib/crypto";
import { ImportFormatError, type ImportResult } from "./types";

// Bitwarden: unencrypted JSON ("File format: .json"), password-protected JSON
// ("File format: .json (Encrypted)", "Password protected") and CSV exports.

interface BitwardenCard {
  cardholderName?: unknown;
  brand?: unknown;
  number?: unknown;
  expMonth?: unknown;
  expYear?: unknown;
  code?: unknown;
}

interface BitwardenIdentity {
  title?: unknown;
  firstName?: unknown;
  middleName?: unknown;
  lastName?: unknown;
  address1?: unknown;
  address2?: unknown;
  address3?: unknown;
  city?: unknown;
  state?: unknown;
  postalCode?: unknown;
  country?: unknown;
  company?: unknown;
  email?: unknown;
  phone?: unknown;
  ssn?: unknown;
  username?: unknown;
  passportNumber?: unknown;
  licenseNumber?: unknown;
}

interface BitwardenSshKey {
  privateKey?: unknown;
  publicKey?: unknown;
}

const join = (sep: string, ...parts: unknown[]) =>
  parts
    .map((p) => str(p).trim())
    .filter(Boolean)
    .join(sep);

/** Extra URLs (beyond the first), kept in the notes. */
function loginExtras(urls: string[]): Array<[string, string]> {
  return urls.length > 1 ? [["Other URLs", urls.slice(1).join(", ")]] : [];
}

interface BitwardenJsonItem {
  type?: unknown;
  name?: unknown;
  notes?: unknown;
  favorite?: unknown;
  folderId?: unknown;
  login?: { username?: unknown; password?: unknown; totp?: unknown; uris?: unknown };
  fields?: unknown;
  card?: unknown;
  identity?: unknown;
  sshKey?: unknown;
}

export function parseBitwardenJson(text: string): ImportResult {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new ImportFormatError("The file isn't valid JSON.");
  }
  const root = data as {
    encrypted?: unknown;
    passwordProtected?: unknown;
    folders?: unknown;
    items?: unknown;
  };
  if (root?.encrypted === true || root?.passwordProtected === true) {
    throw new ImportFormatError(
      "This Bitwarden export is encrypted. Export again with the file format “.json” (unencrypted)."
    );
  }
  if (!root || !Array.isArray(root.items)) {
    throw new ImportFormatError("This doesn't look like a Bitwarden JSON export.");
  }

  // Folder id → name. Items refer to their folder by id.
  const folders = new Map<string, string>();
  if (Array.isArray(root.folders)) {
    for (const f of root.folders as Array<{ id?: unknown; name?: unknown } | null>) {
      if (str(f?.id)) folders.set(str(f?.id), str(f?.name));
    }
  }

  const out = new ImportCollector();
  root.items.forEach((raw: unknown, i) => {
    const row = i + 1;
    if (!raw || typeof raw !== "object") return out.skip(row, "Not an item");
    const item = raw as BitwardenJsonItem;
    const notes = str(item.notes);
    const favorite = item.favorite === true;
    const folder = folders.get(str(item.folderId)) ?? "";
    const fields: Array<[string, string]> = Array.isArray(item.fields)
      ? item.fields
          .map((f: { name?: unknown; value?: unknown }): [string, string] => [
            str(f?.name) || "Field",
            str(f?.value),
          ])
          .filter(([, v]) => v !== "")
      : [];

    switch (item.type) {
      case 1: {
        const login = item.login ?? {};
        const urls = Array.isArray(login.uris)
          ? login.uris.map((u: { uri?: unknown }) => str(u?.uri)).filter(Boolean)
          : [];
        const url = urls[0] ?? "";
        return out.add(
          row,
          loginOrNote(itemName(str(item.name), url), favorite, {
            username: str(login.username),
            password: str(login.password),
            url,
            notes: joinNotes(notes, fieldLines([...loginExtras(urls), ...fields])),
            totp: str(login.totp),
          }),
          folder
        );
      }
      case 2:
        return out.add(
          row,
          noteOrTypedItem(itemName(str(item.name)), favorite, notes, fields),
          folder
        );
      case 3: {
        const card = (item.card ?? {}) as BitwardenCard;
        const month = str(card.expMonth).trim();
        const year = str(card.expYear).trim();
        return out.add(
          row,
          {
            type: "PAYMENT_CARD",
            name: itemName(str(item.name), "", "Card"),
            favorite,
            secret: paymentCard({
              cardholder: str(card.cardholderName),
              number: str(card.number),
              expiry: month && year ? `${month}/${year}` : "",
              cvv: str(card.code),
              brand: str(card.brand),
              notes: joinNotes(notes, fieldLines(fields)),
            }),
          },
          folder
        );
      }
      case 4: {
        const id = (item.identity ?? {}) as BitwardenIdentity;
        // Details without an Identity field of their own are kept in the notes.
        const extras: Array<[string, string]> = [
          ["Company", str(id.company)],
          ["Username", str(id.username)],
          ["Social security number", str(id.ssn)],
          ["Passport number", str(id.passportNumber)],
          ["Licence number", str(id.licenseNumber)],
        ];
        return out.add(
          row,
          {
            type: "IDENTITY",
            name: itemName(str(item.name), "", "Identity"),
            favorite,
            secret: {
              fullName: join(" ", id.title, id.firstName, id.middleName, id.lastName),
              email: str(id.email),
              phone: str(id.phone),
              address1: str(id.address1),
              address2: join(", ", id.address2, id.address3),
              city: str(id.city),
              region: str(id.state),
              postalCode: str(id.postalCode),
              country: str(id.country),
              notes: joinNotes(notes, fieldLines([...extras, ...fields])),
            },
          },
          folder
        );
      }
      case 5: {
        const key = (item.sshKey ?? {}) as BitwardenSshKey;
        return out.add(
          row,
          {
            type: "SSH_KEY",
            name: itemName(str(item.name), "", "SSH key"),
            favorite,
            secret: {
              privateKey: str(key.privateKey),
              publicKey: str(key.publicKey),
              fingerprint: "", // recomputed in the browser before saving
              passphrase: "",
              notes: joinNotes(notes, fieldLines(fields)),
            },
          },
          folder
        );
      }
      default: {
        const details = flattenFields(item.card ?? item.identity ?? item.sshKey);
        if (!str(item.name) && details.length === 0 && !notes) {
          return out.skip(row, "Empty item");
        }
        return out.add(
          row,
          {
            type: "SECURE_NOTE",
            name: itemName(str(item.name), "", "Item"),
            favorite,
            secret: { content: joinNotes(fieldLines(details), notes, fieldLines(fields)) },
          },
          folder
        );
      }
    }
  });
  return out.done();
}

export function parseBitwardenCsv(text: string): ImportResult {
  const table = parseCsv(text);
  requireColumns(table, ["type", "name", "login_password"], "Bitwarden CSV");

  const out = new ImportCollector();
  table.rows.forEach(([row, r]) => {
    const notes = cell(r, "notes");
    const favorite = truthy(cell(r, "favorite"));
    const fields = parseFieldLines(cell(r, "fields"));
    const type = cell(r, "type").trim().toLowerCase();
    const folder = cell(r, "folder");

    if (type === "login") {
      const urls = cell(r, "login_uri")
        .split(/,(?=\s*[a-z][a-z0-9+.-]*:)/i) // several URIs are comma-separated
        .map((u) => u.trim())
        .filter(Boolean);
      const url = urls[0] ?? "";
      return out.add(
        row,
        loginOrNote(itemName(cell(r, "name"), url), favorite, {
          username: cell(r, "login_username"),
          password: cell(r, "login_password"),
          url,
          notes: joinNotes(notes, fieldLines([...loginExtras(urls), ...fields])),
          totp: cell(r, "login_totp"),
        }),
        folder
      );
    }
    if (type === "note") {
      return out.add(
        row,
        noteOrTypedItem(itemName(cell(r, "name")), favorite, notes, fields),
        folder
      );
    }
    if (!cell(r, "name") && !notes && fields.length === 0) return out.skip(row, "Empty row");
    return out.skip(row, `Unsupported Bitwarden type “${type || "(none)"}”`);
  });
  return out.done();
}

/**
 * A password-protected Bitwarden export: decrypted in the browser with its
 * file password (src/lib/crypto/bitwarden-export.ts), then read as the plain
 * JSON export. ("Account restricted" encrypted exports need the Bitwarden
 * account key and can't be imported.)
 */
export async function parseBitwardenEncryptedJson(
  text: string,
  password: string
): Promise<ImportResult> {
  let plain: string;
  try {
    plain = await decryptBitwardenExport(text, password);
  } catch (err) {
    if (err instanceof BitwardenExportError) throw new ImportFormatError(err.message);
    throw err;
  }
  return parseBitwardenJson(plain);
}
