import { KdbxImportError, readKdbx } from "@/lib/crypto";
import { ImportCollector, itemName, loginOrNote } from "./normalize";
import { ImportFormatError, type ImportResult } from "./types";

// KeePass / KeePassXC databases (.kdbx, KDBX 4 and 3.1). Opened in the browser
// with the database password (src/lib/crypto/kdbx.ts); entries become logins
// (or notes and authenticators when they have no login fields), filed in a
// folder named after their group path. The recycle bin is left out.

export async function parseKeePass(data: ArrayBuffer, password: string): Promise<ImportResult> {
  let entries;
  try {
    entries = await readKdbx(data, password);
  } catch (err) {
    if (err instanceof KdbxImportError) throw new ImportFormatError(err.message);
    throw err;
  }
  const out = new ImportCollector();
  entries.forEach((e, i) => {
    const name = itemName(e.title, e.url);
    out.add(
      i + 1,
      loginOrNote(name, false, {
        username: e.username,
        password: e.password,
        url: e.url,
        notes: e.notes,
        totp: e.otp,
      }),
      e.group ?? ""
    );
  });
  return out.done();
}
