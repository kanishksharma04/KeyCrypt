# Store listing: KeyCrypt extension

Text and answers for the Chrome Web Store, Microsoft Edge Add-ons and addons.mozilla.org (AMO).
The extension's version follows the app's (`extension/package.json`, now 0.4.5).

Build the store packages for the public instance:

```bash
KEYCRYPT_APP_URL=https://keycrypt-woad.vercel.app pnpm ext:package
```

and upload `extension/packages/keycrypt-<version>-chrome.zip` to Chrome and Edge, and
`keycrypt-<version>-firefox.zip` to AMO. The zips are build output; don't commit them.

## Default server, and how to change it

`KEYCRYPT_APP_URL` is baked into the build as the **default server**:
`https://keycrypt-woad.vercel.app`. On first run the popup suggests it and asks which KeyCrypt
server to use; the user can accept it or type the address of any other `https://` KeyCrypt server
(one they or their organisation runs). To change it later: **Change** at the bottom of the popup.
For another server the browser asks the user to allow access to that one origin
(`optional_host_permissions`); changing the server locks the extension. The address is the only
thing the extension stores (`chrome.storage.local`).

## Name

KeyCrypt

## Short description (132 characters max)

Fill logins and authenticator codes from your KeyCrypt vault. Unlocked and decrypted locally;
the server only sees ciphertext.

## Description

KeyCrypt is a zero-knowledge password manager. This extension connects to your KeyCrypt account
and fills your saved logins on the site you're on.

- **Unlock locally.** Your master password never leaves your browser. The extension derives your
  vault key on your device (Argon2id) and decrypts your logins there. The KeyCrypt server only ever
  stores and sends ciphertext.
- **Stays unlocked for a while.** Choose 1, 5, 10, 30 or 60 minutes. The key is kept in memory
  only and dropped on timeout, when you click Lock, when you sign out of KeyCrypt, or when the
  browser closes.
- **Fill logins and codes.** One click fills the username and password, or the current
  authenticator (TOTP) code, for the site you're on. Logins are only offered on the site (or its
  subdomains) they were saved for, and only on https:// pages.
- **Save new logins (optional).** Turn on "Offer to save new logins" and, after you sign in or sign
  up somewhere, the extension offers to save the login to your vault, encrypted on your device.

The extension works with any KeyCrypt server. It suggests the public instance,
https://keycrypt-woad.vercel.app, on first run; enter the address of another KeyCrypt server (for
example one you or your organisation runs) instead, then or later from the popup. KeyCrypt is
open source (MIT): https://github.com/kanishksharma04/KeyCrypt

## Category

Productivity (Chrome) / Privacy & Security (Firefox)

## Single purpose (Chrome)

Fill and save logins and authenticator codes from the user's KeyCrypt password vault, decrypting
them locally.

## Permission justifications

| Permission                                                                             | Why it's needed                                                                                                                                                                                                                        |
| -------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `activeTab`                                                                            | To fill a login or code into the page the user is on, only after they click the toolbar button. No access to any other tab.                                                                                                            |
| `scripting`                                                                            | To inject the small fill function into that active tab, and to register the optional save-login content script once the user turns the feature on.                                                                                     |
| `alarms`                                                                               | To drop the unlocked vault key when the user's chosen unlock time runs out (a 30-second check).                                                                                                                                        |
| `cookies`                                                                              | To notice when the user signs out of KeyCrypt (the session cookie is removed) and drop the vault key at once. Only cookies of hosts the extension has access to are visible, and it only acts on the chosen KeyCrypt server's.         |
| `storage`                                                                              | To remember which KeyCrypt server the user chose (its address only). Nothing else is stored: no passwords, keys or vault data.                                                                                                         |
| Host permission for the default KeyCrypt server (`https://keycrypt-woad.vercel.app/*`) | To fetch the user's encrypted vault and save new logins (as ciphertext) through the KeyCrypt API, using the user's existing session.                                                                                                   |
| Optional `https://*/*`                                                                 | Requested only for what the user turns on: access to the one KeyCrypt server they choose (its origin only), and, if they enable "Offer to save new logins", a small content script that notices submitted login forms. Off by default. |

Remote code: none. All code ships in the package; no `eval`. WebAssembly (Argon2id) is allowed
through `'wasm-unsafe-eval'` in the extension's CSP.

## Data the extension handles

| Data                                                      | Where it goes                                                                                                                     | Kept                                                                                                        |
| --------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Master password                                           | Typed into the popup, used on the device to derive the vault key (Argon2id). Never sent anywhere.                                 | Not kept: discarded once the key is derived.                                                                |
| Vault key and decrypted logins and codes                  | Memory of the extension's background worker only. Never sent anywhere or written to storage.                                      | Until the chosen unlock time runs out (1–60 minutes), Lock, sign-out from KeyCrypt, or the browser closing. |
| Encrypted vault (ciphertext)                              | Fetched from the chosen KeyCrypt server's `/api/ext/*` endpoints with the user's existing session cookie.                         | Memory only, with the key.                                                                                  |
| A login the user submits on a website (save feature only) | Memory only, until the user saves it (encrypted on the device, then sent as ciphertext to their KeyCrypt server) or dismisses it. | Up to 5 minutes. Only with "Offer to save new logins" on, which is off by default.                          |
| The chosen server's address                               | `chrome.storage.local` on the device.                                                                                             | Until changed or the extension is removed.                                                                  |
| The KeyCrypt session cookie                               | Read by the browser for requests to the chosen server; the extension only watches for its removal (sign-out) to drop the key.     | Not copied or stored by the extension.                                                                      |

## Privacy

- **Privacy policy:** `https://keycrypt-woad.vercel.app/privacy` for the public instance (section
  "Browser extension"). For another instance, its own `/privacy` page.
- The master password, vault key and decrypted data never leave the user's browser. The extension
  sends the KeyCrypt server only ciphertext (vault items it reads, and new logins it saves,
  encrypted on the device), authenticated with the user's existing KeyCrypt session.
- With "Offer to save new logins" on, a submitted username and password are kept in the
  extension's memory for up to 5 minutes until the user saves or dismisses them, and are never
  sent anywhere unencrypted.
- It talks to no server but the KeyCrypt server the user chose. No analytics, no ads, no
  third-party services, no remote code, no data sold or shared.

Chrome Web Store data-use disclosures: the extension handles **authentication information**
(logins the user saves), only to provide its single purpose, transmitted to the user's own KeyCrypt
server encrypted; it doesn't sell, share or use it for anything else.

Firefox: `browser_specific_settings.gecko.data_collection_permissions` declares
`authenticationInfo` (new logins are sent, encrypted, to the user's KeyCrypt server).

## Firefox (AMO) notes

- **Add-on id:** `keycrypt-extension@keycrypt.app` by default; set `KEYCRYPT_GECKO_ID` before
  packaging to use your own. It can't change once published.
- **Source code:** the package contains bundled, minified code, so AMO asks for the source. Upload
  the repository at the released tag (or `git archive`), with these build steps: Node 22, pnpm 11,
  `pnpm install --frozen-lockfile`, then `KEYCRYPT_APP_URL=<same URL> pnpm ext:package`.
- **Host access:** Firefox lets users withhold the app's host permission; the popup then shows
  "Allow access to KeyCrypt".

## Screenshots to prepare

1. The popup listing logins for a site.
2. The unlock screen with the "Stay unlocked for" choice.
3. "Save login for example.com?" after signing in.
