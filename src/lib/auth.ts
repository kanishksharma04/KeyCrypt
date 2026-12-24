import NextAuth from "next-auth";
import { PrismaAdapter } from "@auth/prisma-adapter";
import Credentials from "next-auth/providers/credentials";
import { db } from "@/lib/db";
import { logAudit } from "@/lib/audit";
import { authConfig } from "@/lib/auth.config";
import { authorizeCredentials } from "@/lib/authorize-credentials";
import { authorizePasskey } from "@/lib/authorize-passkey";
import { checkTokenVersion } from "@/lib/session-version";
import { signedInOrNull, type SignedInSession } from "@/lib/session-guard";

// Full (Node.js) Auth.js config: extends the edge-safe src/lib/auth.config.ts
// with the Prisma adapter, the Credentials provider and the tokenVersion check.

// @auth/prisma-adapter is typed against @prisma/client's PrismaClient, while
// Prisma 7 generates the client into src/generated/prisma. The adapter only calls
// the model delegates (user, account, session, verificationToken), which are the
// same, so the cast is about where the type lives, not its shape.
type AdapterClient = Parameters<typeof PrismaAdapter>[0];

const nextAuth = NextAuth({
  ...authConfig,
  adapter: PrismaAdapter(db as unknown as AdapterClient),

  providers: [
    Credentials({
      credentials: {
        email: { label: "Email", type: "email" },
        password: { label: "Password", type: "password" },
        // Two-factor code (TOTP or backup code), sent on the second step.
        totp: { label: "Two-factor code", type: "text" },
      },
      // Rate limiting, timing equalisation and the email-verified check all
      // live in authorizeCredentials (src/lib/authorize-credentials.ts).
      authorize: (credentials, request) => authorizeCredentials(credentials, request),
    }),
    // Passkey sign-in: a second Credentials provider whose authorize() verifies
    // a WebAuthn assertion (src/lib/authorize-passkey.ts). Same JWT session.
    Credentials({
      id: "passkey",
      name: "Passkey",
      credentials: {
        challengeId: { type: "text" },
        response: { type: "text" },
      },
      authorize: (credentials, request) => authorizePasskey(credentials, request),
    }),
  ],

  callbacks: {
    ...authConfig.callbacks,
    async jwt({ token, user }) {
      // Initial sign-in: user comes from authorize(). Stamp the token with the
      // user's current tokenVersion.
      if (user?.id) {
        token.sub = user.id;
        token.tokenVersion = user.tokenVersion ?? 0;
        token.verCheckedAt = Date.now();
        return token;
      }
      // Every later request: end the session if it has been revoked.
      return checkTokenVersion(token);
    },
  },

  events: {
    async signIn({ user, account, isNewUser }) {
      if (!user.id) return;
      if (account?.provider === "passkey") {
        await logAudit(user.id, "auth.passkey.signin");
        return;
      }
      await logAudit(user.id, isNewUser ? "auth.signup.oauth" : "auth.signin");
    },
  },
});

export const { handlers, signIn, signOut } = nextAuth;

/**
 * The current session, or null. Fails closed: if Auth.js returns anything but a
 * session with a user id (such as the error object it returns when its
 * configuration is broken, GHSA-8fpg-xm3f-6cx3), callers get null, so every
 * `if (!session)` check in the app denies access.
 */
export async function auth(): Promise<SignedInSession | null> {
  return signedInOrNull(await nextAuth.auth());
}
