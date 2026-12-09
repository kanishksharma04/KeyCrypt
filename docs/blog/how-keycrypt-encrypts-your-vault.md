---
title: How KeyCrypt encrypts your vault
date: 2026-12-09
summary: What happens between your master password and the ciphertext the server stores, and what that design still doesn't protect against.
status: published
---

# How KeyCrypt encrypts your vault

KeyCrypt is a small, open-source password manager you can host yourself. Its central promise is
that the server stores your passwords without being able to read them. This post explains how
that works, in plain terms, and is just as plain about what it doesn't protect against.

Everything described here is in the source (`src/lib/crypto`), in the
[threat model](../threat-model.md), and pinned down by
[test vectors](../test-vectors.json) that anyone can check against their own implementation.
KeyCrypt hasn't had an independent security audit yet.

## Two passwords, two jobs

You have an **account password**, which signs you in, and a **master password**, which unlocks
your vault. They are deliberately different. The account password is sent to the server (over
TLS) each time you sign in, so the server can check it. It stores only a slow, salted hash of it.
The master password never leaves your browser. If it were the same password, the server would
learn your vault's secret every time you signed in.

That's the one design decision everything else follows from. (Why not one password? There are
ways, and the [decision record](../adr/0001-account-and-master-password.md) walks through them.
For now, a passkey can do both jobs without typing either password.)

## From master password to vault key

When you create your vault, your browser does this:

1. It picks a random **salt** (16 bytes) and runs your master password through **Argon2id**, a
   password-hashing function designed to be slow and memory-hungry: 64 MiB of memory and three
   passes. The result is a 256-bit **key-encryption key** (KEK). Making each guess cost that much
   memory is what makes a stolen database expensive to attack: every guess at your master
   password costs the attacker the same.
2. It generates a completely random 256-bit **vault key**. This is the key that actually
   encrypts your items.
3. It **wraps** the vault key, meaning it encrypts it under the KEK with AES-256-GCM, and sends
   the server only the wrapped copy, the salt and the Argon2id settings.

So the server holds a locked box (the wrapped vault key) and the instructions for making the
key to it (salt and settings), but not the master password the key is made from.

Unlocking is the same in reverse. Your browser asks for the wrapped key and salt, re-derives the
KEK from what you type, and tries to unwrap. AES-GCM includes an authentication tag, so a wrong
password doesn't produce garbage: it fails cleanly. KeyCrypt also stores a small known message
encrypted with the vault key (a "verification blob") and checks that it decrypts. All of this
happens in your browser; the server never compares anything.

The vault key then lives in your tab's memory as a **non-extractable** Web Crypto key. JavaScript
can ask the browser to encrypt or decrypt with it, but can't read its bytes. When the vault locks
(after 15 minutes of inactivity, or 5 minutes in a background tab), it's gone.

Why the extra layer, instead of using the Argon2id output directly? Because it makes changes
cheap. Changing your master password only re-wraps the same vault key under a new KEK: none of
your items have to be re-encrypted. The same trick gives you a recovery key. If you think the
vault key itself was exposed, **Settings → Vault key** replaces it: your browser re-encrypts
every item and folder name under a new random key and sends it all back in one transaction.

## The recovery key

When you set up your vault you're shown a **recovery key** once: 128 random bits, written as
groups of letters and digits. KeyCrypt derives a second KEK from it (with HKDF-SHA-256; no slow
hashing is needed because it's already random) and wraps the **same** vault key under it. If you
forget your master password, the recovery key unwraps the vault key and you set a new master
password. If you lose both, nobody can open the vault, including whoever runs the server. That's
the price of the server not being able to read it.

If your browser and passkey support the WebAuthn PRF extension, you can also let a passkey unwrap
the vault key, using a third KEK derived from a secret only that passkey produces. The master
password always keeps working.

## Encrypting an item

Each item (a login, a note, an API key, a card…) is turned into a small JSON document, such as
`{"name":"GitHub","secret":{"username":"octocat","password":"…"}}`, and encrypted with the vault
key using AES-256-GCM and a fresh random 12-byte IV. The item's **name** is inside the ciphertext
too, so the server doesn't know that you have an account at your bank, only that you have
"a login".

There's one more detail that matters a lot. Each encryption includes **associated data**: a
label that isn't secret but is authenticated along with the ciphertext. For an item it's
`kc:v2|<your user id>|<item id>|<item type>`. The item id is generated in your browser before
encryption. So if a malicious server tried to swap two of your items, move one of your items to
another account, or relabel a note as a login, the browser would refuse to decrypt it instead of
quietly showing the wrong thing.

Folder names are encrypted the same way, with their own label. Sharing an item with another
KeyCrypt user uses their public key (ECDH on P-256) to wrap a fresh key for just that item, so
only they can open it, and your browser signs the share (ECDSA on P-256) so theirs can check it
came from you. Shared family vaults reuse the same mechanism to hand each member the vault's own
key.

## Noticing a server that tampers

Encryption stops the server from reading or forging an item, but on its own it can't stop the
server from leaving an item out, or serving last month's version of a password you've since
changed. So every time you save, your browser also updates an encrypted **vault manifest**: a list
of every item's ciphertext hash, type, folder, favourite and Trash state, with a counter that goes
up on each change. Each page that lists your vault checks what the server sent against it, and
the browser remembers the highest counter it has seen. A hidden, rolled-back or altered item shows
a warning instead of quietly looking normal. The browser extension runs the same check on the
logins it loads.

## Moving from v1 to v2

The first version of KeyCrypt's vault format ("crypto v1") was simpler. It derived the vault key
directly from the master password with PBKDF2-SHA-256 (600,000 iterations), kept item names in
plain text, and had no associated data. It worked, but it had three weaknesses:

- PBKDF2 is cheap to run on GPUs compared with Argon2id, so offline guessing was cheaper;
- the server could read item names;
- the server could swap ciphertexts between items without the browser noticing.

v1 vaults are upgraded **in your browser** the next time you unlock. KeyCrypt derives the old v1
key from your master password, fetches every item, decrypts it, and re-encrypts it in the v2
format under a brand-new random vault key. Item names move inside the ciphertext, and each item
gets its associated-data label. It then wraps the new vault key under an Argon2id KEK with a new
salt, and sends everything back in one request. The server applies it in a single transaction,
and only if the vault hasn't changed in the meantime: all of it or none of it. Because this
replaces every item, it asks for your account password first. The server never sees a decrypted
item during the upgrade, just as it doesn't the rest of the time. After the upgrade you can
create a recovery key in Settings.

## What this does not protect against

A design like this moves trust; it doesn't remove it. Here is what's left, in the threat model's
own words, summarised:

- **The JavaScript is served by the server.** Your browser runs whatever code the server sends.
  A compromised or malicious server could send a version that records your master password the
  next time you unlock. Every web-based password manager has this problem. KeyCrypt publishes a
  hash of every script in each release, so you can check that a deployment serves the published
  code. That catches a server that swaps in its own code, but not a compromised build, and only
  for the responses you check.
- **A malicious server can still cause trouble**, short of reading your data. The vault manifest
  detects hidden, rolled-back and changed items, but detection isn't prevention: the server can
  still refuse to serve your vault. A browser that has never seen your vault before can't tell an
  old copy of the whole vault from a current one, and the manifest doesn't cover shared vaults or
  timestamps.
- **Metadata is visible.** The server knows how many items you have, of which types, roughly how
  big they are, when they changed, who you share with, and your IP address and browser in the
  activity log.
- **Your device is in scope for attackers.** Malware, a malicious browser extension or someone at
  your unlocked computer can read what you can read.
- **Phishing still works on passwords.** A look-alike site can capture what you type into it.
  Passkey sign-in is phishing-resistant; typing your master password into the wrong page is not.
- **A weak master password is still weak.** Argon2id makes each guess slow, but it can't save a
  password that's in a list of common ones.

If you find a way around any of the protections described here, please report it privately (see
[SECURITY.md](../../SECURITY.md)). If you want to check the implementation, start with the
[security review pack](../security-review.md).
