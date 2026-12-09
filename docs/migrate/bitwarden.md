# Moving from Bitwarden to KeyCrypt

KeyCrypt reads three kinds of Bitwarden export: unencrypted JSON, password-protected JSON and CSV.
Use **password-protected JSON** if you can. It carries the most (cards, identities, SSH keys,
folders, favourites), and the file on your disk stays encrypted the whole time.

The file is read and decrypted in your browser, and each item is encrypted there before it is
saved. The export itself is never uploaded. The importer is
[`src/features/vault/import/bitwarden.ts`](../../src/features/vault/import/bitwarden.ts).

## 1. Export from Bitwarden

Bitwarden's own steps are in its help centre:
[Export vault data](https://bitwarden.com/help/export-your-data/). In short:

1. Open the Bitwarden web vault (or the desktop app) and go to **Tools → Export vault**.
2. For **File format**, choose one of the following:
   - **.json (Encrypted)** with **Export type: Password protected** (recommended). Choose a file
     password; you'll need it once, in KeyCrypt.
   - **.json** (unencrypted).
   - **.csv** (logins and secure notes only, see below).
3. Confirm with your Bitwarden master password and save the file.

Don't choose **Account restricted**. That kind of encrypted export can only be opened with your
Bitwarden account key, so KeyCrypt can't read it. It says "This Bitwarden export is encrypted"
and asks for another export.

Your personal export doesn't include items owned by a Bitwarden organization. If you need those,
an organization admin can export them separately.

## 2. Import into KeyCrypt

1. Unlock your vault and open **Settings → Import**.
2. Choose the file. KeyCrypt recognises the format; check that **Format** reads "Bitwarden
   (.json, password protected)", "Bitwarden (.json, unencrypted)" or "Bitwarden (.csv)".
3. For a password-protected export, enter the **Export password** you chose in Bitwarden.
4. Click **Preview import**. The preview shows how many items of each type will be imported,
   how many folders, and every row that will be skipped and why.
5. Click **Import**. Items are saved in batches of 50.

Importing the same file twice creates every item twice: KeyCrypt doesn't look for duplicates.

## What comes across

From a JSON export (password protected or not):

| Bitwarden                                                 | In KeyCrypt                                                                                                                                                                                   |
| --------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Login                                                     | A login: name, username, password, the first URL, notes, and the TOTP key as a login authenticator                                                                                            |
| Login with more than one URL                              | The first URL in the URL field, the others in the notes as `Other URLs: …`                                                                                                                    |
| Login with only a TOTP key (no username, password or URL) | An authenticator                                                                                                                                                                              |
| Secure note                                               | A secure note (or an API key, Wi-Fi password, card, identity or SSH key if it has exactly the custom fields KeyCrypt's own CSV export writes for that type)                                   |
| Card                                                      | A payment card: cardholder, number, expiry as MM/YY, CVV; the brand is worked out from the number                                                                                             |
| Identity                                                  | An identity: full name (title, first, middle, last), email, phone, address, city, region, postcode, country. Company, username, social security, passport and licence numbers go in the notes |
| SSH key                                                   | An SSH key: private and public key. The fingerprint is always recomputed in your browser, never taken from the file                                                                           |
| Custom fields (text, hidden, boolean)                     | Lines in the notes, `Field name: value`                                                                                                                                                       |
| Folder                                                    | A KeyCrypt folder with the same name. A folder you already have with that name (ignoring case) is reused                                                                                      |
| Favourite                                                 | Favourite                                                                                                                                                                                     |

From a CSV export: logins and secure notes only, with their folder, favourite, custom fields,
every URL (the first in the URL field) and the TOTP key. Bitwarden doesn't write cards or
identities to CSV; any other row type is skipped as "Unsupported Bitwarden type".

## What's left out

- **Password history**, **passkeys** stored in logins, **collections**, the **master password
  re-prompt** setting and **URI match detection** settings.
- **Linked** custom fields (they have no value of their own).
- **Attachments** (Bitwarden doesn't put them in exports).
- Items in Bitwarden's **Trash** (also not exported).
- A **TOTP value KeyCrypt can't read** isn't lost: it stays in the notes as `TOTP: …`.
- Item names over 100 characters are shortened. An item with a field over KeyCrypt's limits
  (for example notes over 10,000 characters) is skipped, and the preview says which field.

## If it doesn't work

| Message                                                                      | What to do                                                                                                                                                                                                       |
| ---------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Wrong password for this Bitwarden export.                                    | Re-enter the file password you chose when exporting (not your Bitwarden master password, unless they're the same)                                                                                                |
| This Bitwarden export is encrypted. Export again…                            | It's an "Account restricted" export. Export again as **Password protected** or as unencrypted **.json**                                                                                                          |
| This Bitwarden export uses key settings KeyCrypt can't open.                 | The file's KDF settings are outside the bounds KeyCrypt accepts (PBKDF2 5,000–2,000,000 iterations; Argon2id 2–10 iterations, 16–1,024 MiB, parallelism 1–16). Export again with your account's default settings |
| This doesn't look like a Bitwarden … export                                  | Check the file and the **Format** you picked. A CSV needs the `type`, `name` and `login_password` columns                                                                                                        |
| This import needs N new folders, which would take you past the limit of 200. | Merge or delete some folders in Bitwarden, or in KeyCrypt, and try again                                                                                                                                         |

## 3. Check, then delete the export

1. Compare the counts in KeyCrypt with Bitwarden, and open a few items, including any with
   TOTP codes, cards or custom fields.
2. **Delete the export file** and empty your computer's trash. An unencrypted `.json` or `.csv`
   holds every password in plain text. Check your Downloads folder too, and any folder that syncs
   to a cloud service (if the file landed there, delete it from the service's own trash as well).
   A password-protected export is safer to leave lying around, but delete it as well once you're
   done.
3. Keep your Bitwarden account until you're sure everything you need is in KeyCrypt.
