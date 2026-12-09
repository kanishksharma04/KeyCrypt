# Moving from 1Password to KeyCrypt

KeyCrypt imports 1Password's **CSV** export. It doesn't read 1Password's own `.1pux` format.

A CSV file isn't encrypted: while it exists, anyone who can read it has your passwords. Export
it, import it straight away, then delete it (step 3).

The file is read in your browser and each item is encrypted there before it is saved; the CSV
itself is never uploaded. The importer is
[`src/features/vault/import/onepassword.ts`](../../src/features/vault/import/onepassword.ts).

## 1. Export from 1Password

1Password's own steps are in its support site:
[Export your data from 1Password](https://support.1password.com/export/). In short:

1. In the 1Password desktop app, choose **File → Export** and pick the account.
2. Enter your 1Password account password.
3. Choose **CSV** as the format and save the file.

1Password's CSV holds the columns KeyCrypt reads: Title, Url, Username, Password, OTPAuth,
Favorite, Archived, Tags and Notes (older exports with `website` and `notesPlain` columns work
too). Items that 1Password doesn't write to CSV can't be imported this way; compare the counts
after importing (step 3) and copy anything missing by hand.

## 2. Import into KeyCrypt

1. Unlock your vault and open **Settings → Import**.
2. Choose the CSV. Check that **Format** reads "1Password (.csv)"; if the file wasn't
   recognised, choose it yourself. The file needs a Title and a Password column.
3. Click **Preview import**. The preview shows how many items of each type will be imported and
   every row that will be skipped and why.
4. Click **Import**.

Importing the same file twice creates every item twice: KeyCrypt doesn't look for duplicates.

## What comes across

| 1Password CSV column | In KeyCrypt                                                                       |
| -------------------- | --------------------------------------------------------------------------------- |
| Title                | The item's name (if it's empty, the website's host name)                          |
| Url                  | The URL. If the cell holds several URLs, one per line, only the **first** is kept |
| Username, Password   | Username and password                                                             |
| OTPAuth              | The login's authenticator (TOTP) key                                              |
| Favorite             | Favourite                                                                         |
| Tags                 | A `Tags: …` line in the notes                                                     |
| Notes                | Notes                                                                             |

A row with no username, password or URL becomes an **authenticator** if it has a TOTP key, and a
**secure note** otherwise.

## What's left out

- **Vaults and folders**: the CSV doesn't say which vault an item was in, so everything is
  imported without a folder. Create folders in KeyCrypt afterwards if you want them.
- **Archived** items are imported like any other item (the Archived column is ignored). Delete
  the ones you don't want, or remove those rows from the CSV first.
- **Additional URLs** after the first one in a cell.
- Anything that isn't in the CSV: attachments, document items, passkeys, item history and custom
  sections.
- A **TOTP value KeyCrypt can't read** isn't lost: it stays in the notes as `TOTP: …`.
- Item names over 100 characters are shortened. A row with a field over KeyCrypt's limits (for
  example notes over 10,000 characters) is skipped, and the preview says which field. Empty rows
  are skipped.

## 3. Check, then delete the export

1. Compare the number of items in KeyCrypt with 1Password, and open a few, including ones with
   one-time passwords.
2. **Delete the CSV** and empty your computer's trash. It holds every password in plain text.
   Check your Downloads folder too, and any folder that syncs to a cloud service (if the file
   landed there, delete it from the service's own trash as well).
3. Keep your 1Password account until you're sure everything you need is in KeyCrypt.
