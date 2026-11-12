import NextAuth from "next-auth";
import { PrismaAdapter } from "@auth/prisma-adapter";
import Credentials from "next-auth/providers/credentials";
import { db } from "@/lib/db";
import { logAudit } from "@/lib/audit";
import { authConfig } from "@/lib/auth.config";
import { authorizeCredentials } from "@/lib/authorize-credentials";
import { authorizePasskey } from "@/lib/authorize-passkey";
import { checkTokenVersion } from "@/lib/session-version";

// Full (Node.js) Auth.js config: extends the edge-safe src/lib/auth.config.ts
// with the Prisma adapter, the Credentials provider and the tokenVersion check.

export const { handlers, auth, signIn, signOut } = NextAuth({
  ...authConfig,
  adapter: PrismaAdapter(db),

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
