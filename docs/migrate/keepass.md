# Moving from KeePass or KeePassXC to KeyCrypt

KeyCrypt opens a KeePass database (`.kdbx`, KDBX 4 or 3.1) directly, with the database password.
You don't need to export anything to an unencrypted file.

The database is opened in your browser (with [kdbxweb](https://github.com/keeweb/kdbxweb)), and
each entry is encrypted with your vault key there before it is saved; the database and its
password are never uploaded. The importer is
[`src/features/vault/import/keepass.ts`](../../src/features/vault/import/keepass.ts) and
[`src/lib/crypto/kdbx.ts`](../../src/lib/crypto/kdbx.ts); the design is in
[ADR 0004](../adr/0004-encrypted-imports.md).

## 1. Get the database ready

1. Close KeePass or KeePassXC so the file is saved, then **make a copy** of your `.kdbx` file and
   import the copy.
2. KeyCrypt opens databases protected by a **password only**. If yours also uses a **key file**
   or a **hardware key** (YubiKey challenge-response), open the copy in KeePass or KeePassXC and
   change its credentials to a password only (KeePassXC: **Database → Database Security**;
   KeePass 2: **File → Change Master Key**), then save it. Leave your original database as it is.
3. KeePass 1.x (`.kdb`) files can't be opened. Open them in KeePassXC or KeePass 2 and save as
   `.kdbx` first.

## 2. Import into KeyCrypt

1. Unlock your vault and open **Settings → Import**.
2. Choose the `.kdbx` file. KeyCrypt recognises it from its first bytes; **Format** reads
   "KeePass / KeePassXC (.kdbx)".
3. Enter the **Database password**.
4. Click **Preview import**. Opening the database can take a few seconds: KeyCrypt runs the
   database's own key derivation (Argon2 or AES-KDF) in your browser. The preview shows how many
   items of each type will be imported, how many folders, and every entry that will be skipped and
   why.
5. Click **Import**.

Importing the same file twice creates every item twice: KeyCrypt doesn't look for duplicates.

## What comes across

| KeePass entry                           | In KeyCrypt                                                                                                                                                                                                                                                       |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Title, UserName, Password, URL, Notes   | A login with those fields (if the title is empty, the URL's host name)                                                                                                                                                                                            |
| KeePassXC TOTP (the `otp` field)        | The login's authenticator (TOTP) key                                                                                                                                                                                                                              |
| Entry with no username, password or URL | An authenticator if it has a TOTP key, a secure note (holding its notes) otherwise                                                                                                                                                                                |
| Group                                   | A KeyCrypt folder named after the group's **path**, for example `Work/Servers`. KeyCrypt folders aren't nested, so each group becomes its own folder. Entries at the top level have no folder. A folder you already have with that name (ignoring case) is reused |

## What's left out

- The **Recycle Bin** group and everything in it.
- **Custom string fields** (other than KeePassXC's `otp`), **attachments**, **entry history**,
  **tags**, **icons**, **expiry dates** and **auto-type** settings.
- **TOTP set up by a KeePass 2 plugin** or KeePass 2.47+'s own `TimeOtp-…` fields: only
  KeePassXC's `otp` field is read. Add those authenticators in KeyCrypt by hand (New item →
  Authenticator, with the setup key).
- KeePass has no favourites, so nothing is marked as a favourite.
- Item names over 100 characters are shortened. An entry with a field over KeyCrypt's limits (for
  example notes over 10,000 characters) is skipped, and the preview says which field.

## If it doesn't work

| Message                                                                      | What to do                                                                                                                                                                                                                           |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Wrong password for this KeePass database.                                    | Re-enter the database password. If the database also uses a key file or hardware key, see step 1                                                                                                                                     |
| This isn't a KeePass database KeyCrypt can read.                             | Check it's a `.kdbx` file (KDBX 3.1 or 4) and not damaged; open it in KeePassXC and save it again                                                                                                                                    |
| This database uses key settings KeyCrypt can't open.                         | The database's Argon2 settings are outside the bounds KeyCrypt accepts (memory 8 KiB–1 GiB, 1–100 iterations, parallelism 1–16). Lower them on the copy (KeePassXC: **Database → Database Security → Encryption Settings**) and save |
| This import needs N new folders, which would take you past the limit of 200. | Merge some groups in the copy, or delete some KeyCrypt folders, and try again                                                                                                                                                        |

## 3. Check, then delete the copy

1. Compare the number of entries with KeyCrypt (the Recycle Bin isn't counted), and open a few,
   including any with TOTP codes.
2. **Delete the copy** you made, especially if you changed it to a password only. The database is
   still encrypted, but the copy has weaker protection than your original if you removed a key
   file.
3. Keep your original database until you're sure everything you need is in KeyCrypt.
