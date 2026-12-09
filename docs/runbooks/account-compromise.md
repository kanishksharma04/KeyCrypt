# Runbook: an account secret or device was exposed

Use this when one of your KeyCrypt secrets, or a device signed in to KeyCrypt, may be in someone
else's hands: a password in a screenshot or a shared screen, a lost laptop or phone, a recovery
kit left on a printer, a phone with your authenticator app that was stolen.

KeyCrypt has two passwords, and they protect different things
([ADR 0001](../adr/0001-account-and-master-password.md)):

- the **account password** signs you in to the server. It never decrypts anything.
- the **master password** unlocks your vault, in your browser. The server never sees it.

Someone who has only your account password can sign in and see what the server sees (item types,
counts, dates, folders as ciphertext; see the [threat model](../threat-model.md#what-the-server-sees)),
delete things, or lock you out, but can't read your vault. Someone who also has your master
password, or your recovery key, can read it.

## Start here

| What was exposed                                   | Do these sections                                                                                                                                                                                          |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Account password                                   | [1](#1-change-the-account-password), [2](#2-sign-out-of-all-devices), [3](#3-check-recent-activity), [4](#4-review-passkeys-and-two-factor-sign-in)                                                        |
| Master password                                    | [5](#5-change-the-master-password), [6](#6-rotate-the-vault-key), [8](#8-change-the-passwords-stored-in-your-vault), then 2 and 3                                                                          |
| Recovery key (or the printed recovery kit)         | [7](#7-create-a-new-recovery-kit) (or 6, which also gives you a new key), then 3                                                                                                                           |
| Phone or app with your TOTP codes, or backup codes | [4](#4-review-passkeys-and-two-factor-sign-in), then 2 and 3                                                                                                                                               |
| A signed-in device (lost, stolen, used by others)  | [2](#2-sign-out-of-all-devices), [3](#3-check-recent-activity), [4](#4-review-passkeys-and-two-factor-sign-in); if the vault was unlocked on it or its master password could be known too, also 5, 6 and 8 |
| Not sure                                           | All of them, in order                                                                                                                                                                                      |

Work from a device you trust. Most steps below ask you to confirm your **account password** first
(the "Confirm your account password" dialog); a confirmation lasts five minutes.

## 1. Change the account password

Settings has no "change account password" form. You change it with a reset link sent by email:

1. Sign out, or open a private window, and go to the sign-in page (`/auth/signin`).
2. Choose **Forgot password?** (`/auth/forgot-password`) and enter your account email. You can ask
   for at most three links an hour.
3. Open the link in the email (it works once, for one hour) and set a new account password on the
   reset page (`/auth/reset-password`). It must be 12–128 characters and rated "Strong".

Setting a new password also bumps your account's `tokenVersion`, which ends every existing session,
on every device, within a minute (the same as [step 2](#2-sign-out-of-all-devices)). Your vault,
master password, passkeys and two-factor sign-in are not changed.

The reset needs the server to send email. If it can't (for an operator: the
[admin page](../self-hosting.md#the-admin-page) reports email delivery as "Not configured"), no
link arrives: ask the operator to set up `SMTP_*` first, and meanwhile do steps 2 and 4 so the old
password alone can't sign anyone in.

A password reset doesn't appear in Recent activity.

## 2. Sign out of all devices

**Settings → Sign out → Sign out of all devices**, then confirm your account password.

The server bumps `User.tokenVersion`. Every session token (all browsers, the installed app and the
browser extension's session) is checked against it at least once a minute and ends at the next
check; this browser is signed out at once. Recent activity shows **Signed out of all devices**.

What it doesn't do:

- It doesn't change any password: if the account password is known to someone else, they can sign
  in again. Do [step 1](#1-change-the-account-password) and [step 4](#4-review-passkeys-and-two-factor-sign-in).
- A vault that is already unlocked on another device keeps its key in that tab's memory until it
  locks, the tab closes or the page reloads; the session ending stops it from loading or saving
  anything new. The browser extension forgets its key when it locks (after its unlock period) or
  when the browser stops it.
- The encrypted offline copy (`/offline`) stays on the other device. It is ciphertext that only
  your master password (or the vault key) opens. If the master password may be known too, see
  [step 6](#6-rotate-the-vault-key) and [step 8](#8-change-the-passwords-stored-in-your-vault).

## 3. Check Recent activity

**Settings → Recent activity** lists your last 50 security events with the time, IP address and
browser. Entries are kept for 180 days, or what the operator set in `AUDIT_RETENTION_DAYS`. Look for events you didn't do, especially:

- **Signed in**, **Signed in with a passkey**, **Signed in with a backup code**
- **Confirmed account password** and **Wrong account password entered**
- **Email change requested**, **Email address changed**
- **Two-factor sign-in turned off**, **Passkey added**, **Passkey set up to unlock the vault**
- **Vault exported**, **Item shared**, **Sharing turned on**, **Added a member to a shared vault**
- **Recovery key created**, **Recovery key used**, **Master password changed**, **Vault key rotated**
- **Item moved to Trash**, **Item deleted forever**

An unknown **Recovery key used** or **Master password changed** means someone could open your vault:
do sections 5–8. An unknown **Vault exported** means someone had your vault unlocked in that
browser (the export is decrypted there): do sections 5–8. An unknown **Email address changed**
means the account itself was taken over: contact the operator of your KeyCrypt server.

## 4. Review passkeys and two-factor sign-in

**Settings → Passkeys**: remove any passkey you don't recognise, or that lives on the lost device
(**Remove passkey**, after confirming your account password). Removing a passkey also removes its
"unlock vault" setup. Recent activity shows **Passkey removed**.

**Settings → Two-factor sign-in**:

- If it's off, turn it on (**Turn on two-factor sign-in**). With it on, the account password alone
  no longer signs anyone in.
- If the phone or app with your codes, or your backup codes, were exposed: **Turn off** (enter a
  code from the app, or a backup code, and confirm your account password), then turn it on again.
  You scan a new QR code, the old secret stops working, and you get ten new backup codes.
- If you lost the authenticator, sign in with one of your backup codes, then do the same.

## 5. Change the master password

**Settings → Master password**: enter the current master password and a new one (12–128
characters, rated "Strong"), then confirm your account password. Recent activity shows **Master
password changed**.

This re-wraps the vault key under the new password; **the vault key itself stays the same**. Anyone
who had the old master password and a copy of the old wrapped key (a database backup, an offline
copy, a past session) can still derive that key. So after a master-password exposure, also do
[step 6](#6-rotate-the-vault-key).

If you no longer know the master password (someone changed it), use **Use recovery key** on the
unlock page (`/vault/unlock`) to set a new one, then continue with step 6.

## 6. Rotate the vault key

**Settings → Vault key → Rotate vault key**: enter your master password, choose **Continue**, then
confirm your account password (**Rotate key**). Recent activity shows **Vault key rotated**.

The browser makes a new vault key and re-encrypts every item, folder name and your sharing private
key under it, wraps it under your current master password, and gives you a **new recovery key**
(save it; the old one stops working). Then:

- your master password stays the same, so change it first ([step 5](#5-change-the-master-password)) if
  it was exposed;
- passkeys still sign you in, but "Use to unlock vault" must be set up again;
- other tabs lock now; the browser extension and other devices must unlock again;
- offline copies on other devices keep the old key until they next open the vault online.

Rotation protects what you store from now on. It can't take back what was already readable.

Limits that rotation doesn't fix (see the [threat model](../threat-model.md)):

- your **sharing key pair is never replaced**; its private key is only re-encrypted. Someone who had
  your vault key could open items shared with you (and family vaults sealed for you) as long as
  they can also read the server's ciphertext;
- **shared vaults are not re-keyed**. If you belong to a family vault, its key was readable to
  whoever had your vault key; the owner can move items into a new shared vault.

## 7. Create a new recovery kit

**Settings → Recovery kit → Replace recovery key**, then confirm your account password (**Replace
key**). The new key is shown once: save or print it, and store it offline. The old key stops
working at once. Recent activity shows **Recovery key created**.

A recovery key only works together with a signed-in account and an account-password confirmation.
If you think someone had the old recovery key **and** account access or a database copy, rotate the
vault key instead ([step 6](#6-rotate-the-vault-key)), which also gives you a new recovery key.

## 8. Change the passwords stored in your vault

If someone may have read your vault (they had the master password or the recovery key, and the
account or a database copy), treat every secret in it as exposed: change the passwords, API keys,
SSH keys and card details stored there, starting with your email account and anything that can
reset other passwords. **Vault health** on the dashboard helps you find logins; work through the other item types by
hand.

## Operators

If you run the server and a user reports a takeover, you can disable the account from `/admin`
(**Disable**): sign-in is refused, `tokenVersion` is bumped, and current sessions end. Recorded as
**Disabled an account (operator)** in your own Recent activity. Operators can't see or reset vault
data.

If a server secret leaked (`AUTH_SECRET`, `TOTP_ENCRYPTION_KEY`, `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY`,
the database URL, `CRON_SECRET`), see the secrets section of the
[release process](../release-process.md#secrets) and report it as described in
[SECURITY.md](../../SECURITY.md).

## Report it

If you think the exposure came from a bug in KeyCrypt, report it privately as described in
[SECURITY.md](../../SECURITY.md).
