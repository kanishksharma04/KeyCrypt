# Moving from LastPass to KeyCrypt

KeyCrypt imports LastPass's **CSV** export.

A CSV file isn't encrypted: while it exists, anyone who can read it has your passwords. Export
it, import it straight away, then delete it (step 3).

The file is read in your browser and each item is encrypted there before it is saved; the CSV
itself is never uploaded. The importer is
[`src/features/vault/import/lastpass.ts`](../../src/features/vault/import/lastpass.ts).

## 1. Export from LastPass

LastPass moves its export option between versions, so follow the current steps in LastPass's
help centre (search it for "export vault items"). It's under **Advanced options → Export** in
the web vault, or in the browser extension's account menu. Choose the **LastPass CSV** format,
confirm with your master password and save the file. If the export opens as text in a browser
tab instead of downloading, save that page as a `.csv` file.

The file starts with the header `url,username,password,totp,extra,name,grouping,fav`. KeyCrypt
needs the `url`, `username`, `password`, `extra` and `name` columns.

## 2. Import into KeyCrypt

1. Unlock your vault and open **Settings → Import**.
2. Choose the CSV. Check that **Format** reads "LastPass (.csv)"; if the file wasn't recognised,
   choose it yourself.
3. Click **Preview import**. The preview shows how many items of each type will be imported and
   every row that will be skipped and why.
4. Click **Import**.

Importing the same file twice creates every item twice: KeyCrypt doesn't look for duplicates.

## What comes across

| LastPass                              | In KeyCrypt                                                             |
| ------------------------------------- | ----------------------------------------------------------------------- |
| Site (a row with a real URL)          | A login: name, URL, username, password, and the `extra` column as notes |
| `totp`                                | The login's authenticator (TOTP) key                                    |
| `fav`                                 | Favourite                                                               |
| `grouping` (the folder)               | A `Folder: …` line in the notes, **not** a KeyCrypt folder              |
| Secure note (URL `http://sn`)         | A secure note holding the note's text                                   |
| Row with no username, password or URL | An authenticator if it has a TOTP key, a secure note otherwise          |

LastPass exports its structured notes (credit cards, addresses, bank accounts, Wi-Fi and so on)
as secure notes whose text starts with `NoteType:…` and lists each field on its own line.
KeyCrypt keeps that text as a **secure note**; it doesn't turn it into a card or identity. You
can create those items in KeyCrypt and copy the details across.

## What's left out

- **Folders** become a line in the notes, so you'll need to file items into KeyCrypt folders
  yourself.
- **Attachments**, **password history** and **shared-folder** settings (they aren't in the CSV).
- A **TOTP value KeyCrypt can't read** isn't lost: it stays in the notes as `TOTP: …`.
- Item names over 100 characters are shortened. A row with a field over KeyCrypt's limits (for
  example notes over 10,000 characters) is skipped, and the preview says which field. Empty rows
  are skipped.

## 3. Check, then delete the export

1. Compare the number of items in KeyCrypt with LastPass, and open a few, including secure notes.
2. **Delete the CSV** (and the browser tab, if it opened as text) and empty your computer's trash.
   It holds every password in plain text. Check your Downloads folder too, and any folder that
   syncs to a cloud service (if the file landed there, delete it from the service's own trash as
   well).
3. Keep your LastPass account until you're sure everything you need is in KeyCrypt.
