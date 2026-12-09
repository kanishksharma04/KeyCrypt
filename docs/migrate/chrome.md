# Moving from Chrome or Edge to KeyCrypt

KeyCrypt imports the **CSV** file that Chrome's and Edge's password managers export.

A CSV file isn't encrypted: while it exists, anyone who can read it has your passwords. Export
it, import it straight away, then delete it (step 3).

The file is read in your browser and each item is encrypted there before it is saved; the CSV
itself is never uploaded. The importer is
[`src/features/vault/import/chrome.ts`](../../src/features/vault/import/chrome.ts).

## 1. Export from the browser

**Chrome:** open Google Password Manager (**Settings → Autofill and passwords → Google Password
Manager**, or go to `chrome://password-manager/settings`), choose **Export passwords**, confirm
with your computer's password if asked, and save the file. Google's steps:
[Export passwords](https://support.google.com/chrome/answer/95606).

**Edge:** open **Settings → Passwords** (in recent versions it's part of Wallet), open the **…**
menu, choose **Export passwords** and save the file.

The file starts with the header `name,url,username,password` (Chrome adds a `note` column).
KeyCrypt needs the `url`, `username` and `password` columns.

## 2. Import into KeyCrypt

1. Unlock your vault and open **Settings → Import**.
2. Choose the CSV. Check that **Format** reads "Chrome / Edge (.csv)"; if the file wasn't
   recognised, choose it yourself.
3. Click **Preview import**. The preview shows how many logins will be imported and every row that
   will be skipped and why.
4. Click **Import**.

Importing the same file twice creates every item twice: KeyCrypt doesn't look for duplicates.

## What comes across

| Browser CSV column | In KeyCrypt                                           |
| ------------------ | ----------------------------------------------------- |
| name               | The login's name (if it's empty, the URL's host name) |
| url                | URL                                                   |
| username, password | Username and password                                 |
| note               | Notes                                                 |

Every row becomes a **login**. There are no folders or favourites in a browser export.

## What's left out

- **Rows without a password** are skipped as "No password" (browsers also save "never save a
  password for this site" entries, which have none).
- **Passkeys**, saved **payment cards** and **addresses**: browsers don't put them in the
  password export. Add cards and identities in KeyCrypt by hand if you want them there.
- Item names over 100 characters are shortened. A row with a field over KeyCrypt's limits (for
  example a URL over 2,048 characters) is skipped, and the preview says which field. Empty rows
  are skipped.

## 3. Check, then delete the export

1. Compare the number of logins in KeyCrypt with the browser, and open a few.
2. **Delete the CSV** and empty your computer's trash. It holds every password in plain text.
   Check your Downloads folder too, and any folder that syncs to a cloud service (if the file
   landed there, delete it from the service's own trash as well).
3. Once you use KeyCrypt to fill passwords, turn off the browser's own **Offer to save
   passwords** and delete the passwords saved there, so they don't stay in two places.
