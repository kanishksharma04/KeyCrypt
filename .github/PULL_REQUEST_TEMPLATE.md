## What and why

<!-- What this changes and the problem it solves. Link the issue ("Closes #123") or discussion. -->

## How it was tested

<!-- The commands you ran and what you checked by hand. -->

- [ ] `pnpm typecheck`, `pnpm lint` and `pnpm test` pass
- [ ] `pnpm test:integration` passes (if server code, schemas or migrations changed)
- [ ] `pnpm test:e2e` passes (if a user flow changed)
- [ ] `pnpm test:extension` passes (if the extension changed)

## Security checklist

- [ ] Cryptography stays in `src/lib/crypto` and is imported only via `@/lib/crypto`
- [ ] `pnpm check:budget` passes (the crypto core stays within its size budget)
- [ ] Changes to `src/lib/crypto` are bug or security fixes only (crypto feature freeze until the
      audit report, see CONTRIBUTING.md)
- [ ] This change widens what an auditor must review, and an ADR is included (leave unticked if it
      doesn't widen it)
- [ ] The server still never receives the master password, the vault key or decrypted data
- [ ] Every new server action calls `auth()`, `safeParse`s its input and scopes queries by the user
- [ ] Nothing secret is logged, toasted or sent anywhere new
- [ ] README's security table, `docs/threat-model.md` and the landing page's server note are
      updated if what the server stores or sees changed
