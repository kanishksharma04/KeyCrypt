# Contributing to KeyCrypt

Thanks for helping. KeyCrypt is a zero-knowledge password manager, so a few rules are stricter than
in most projects; they are listed under [Security rules](#security-rules).

- **Questions and ideas**: [Discussions](https://github.com/kanishksharma04/KeyCrypt/discussions).
- **Bugs and feature requests**: [issues](https://github.com/kanishksharma04/KeyCrypt/issues/new/choose).
- **Security vulnerabilities**: never in public. Follow [SECURITY.md](SECURITY.md).

## Setup

You need Node.js 22, pnpm 11 and PostgreSQL 16 (local, or `docker compose -f docker-compose.test.yml up -d --wait`).

```bash
git clone https://github.com/kanishksharma04/KeyCrypt.git && cd KeyCrypt
pnpm install
cp .env.example .env.local          # set DATABASE_URL and AUTH_SECRET (openssl rand -base64 32)
pnpm db:deploy                      # apply migrations to your development database
pnpm dev                            # http://localhost:3000
```

Emails are printed to the console in development, so sign-up works without SMTP.

## Tests

| Command                 | What it runs                                                                                                |
| ----------------------- | ----------------------------------------------------------------------------------------------------------- |
| `pnpm typecheck`        | TypeScript for the app and the extension                                                                    |
| `pnpm lint`             | ESLint (CI uses `--max-warnings 0`)                                                                         |
| `pnpm test`             | Unit and component tests (Vitest), no database                                                              |
| `pnpm test:integration` | Server actions against a real PostgreSQL; needs `DATABASE_URL_TEST` (its database name must contain `test`) |
| `pnpm test:e2e`         | Playwright against a production build, including the accessibility checks in `e2e/a11y.spec.ts`             |
| `pnpm test:extension`   | The browser extension, loaded in Chromium                                                                   |

`typecheck`, `lint` and `test` must pass before every commit. Run `test:integration` when you change
server code, schemas or migrations, and `test:e2e` when you change a user flow. Tests live next to
the code in `__tests__` folders; database-backed ones are `*.integration.test.ts`.

## Commits and pull requests

- [Conventional Commits](https://www.conventionalcommits.org/) (`feat:`, `fix:`, `docs:`, …),
  checked by a commit hook. lint-staged formats staged files with ESLint and Prettier.
- Never bypass the hooks (`--no-verify`).
- Database changes go through Prisma Migrate: edit `prisma/schema.prisma`, run
  `pnpm db:migrate --name <change>` against a development database, and commit the migration folder.
  Never run `db:push` on a database with data.
- Keep pull requests focused, and fill in the template, including its security checklist.
- New dependencies: prefer none. Pin new security-relevant ones to exact versions, and say why the
  dependency is needed.

## Security rules

These come from [CLAUDE.md](CLAUDE.md) and are checked in review:

1. All cryptography lives in `src/lib/crypto` and is imported only through `@/lib/crypto`
   (`index.ts`), never from its sub-modules. The extension imports the same module.
2. The server never receives the master password, the vault key or decrypted secrets. Server
   actions accept and return ciphertext only.
3. Every server action (`src/server/*`, `"use server"`) calls `auth()`, returns early without a
   session, and scopes every Prisma query by `session.user.id` (put `userId` in the `where` clause
   of updates and deletes).
4. Every exported server action `safeParse`s its input first and answers `{ error: "Invalid input" }`
   without echoing it.
5. Destructive actions (master-password change, signing out everywhere, plain CSV export, two-factor
   setup and removal, email change, account deletion) require a recent account-password
   confirmation (`requireRecentReauth`).
6. Never use `Math.random` for anything secret: `crypto.getRandomValues` in the browser,
   `randomBytes` on the server.
7. Never log, toast or send secrets, keys or decrypted data. Security-relevant events go to the
   audit log (`logAudit`) without secret content.
8. Respect `noUncheckedIndexedAccess`: handle `undefined` instead of silencing it.

If your change alters what the server stores or can see, update the README's security table,
[docs/threat-model.md](docs/threat-model.md) and the landing page's "What the server can see"
note in the same pull request. Changes to `src/lib/crypto` should also update the
[review pack](docs/security-review.md) and, for new constructions, the test vectors
(`node scripts/generate-test-vectors.mjs`).

## Licence

By contributing you agree that your contribution is licensed under the [MIT licence](LICENSE).
