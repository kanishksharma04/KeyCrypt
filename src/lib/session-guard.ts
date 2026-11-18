import type { Session } from "next-auth";

// What counts as "signed in". Edge-safe and pure, so the proxy (src/proxy.ts)
// and the Node-side auth() (src/lib/auth.ts) share it.
//
// When Auth.js's server configuration is broken, it hands back an error object
// such as { message: "There was a problem with the server configuration..." }
// instead of null (GHSA-8fpg-xm3f-6cx3). That object is truthy, so a plain
// `!!session` or `if (!session)` check would let every visitor in. Only a
// session that names a user id counts; anything else fails closed.

export type SignedInSession = Session & { user: Session["user"] & { id: string } };

/** True only for a session object whose user has a non-empty string id. */
export function hasSession(value: unknown): value is SignedInSession {
  if (typeof value !== "object" || value === null) return false;
  const user = (value as { user?: unknown }).user;
  if (typeof user !== "object" || user === null) return false;
  const id = (user as { id?: unknown }).id;
  return typeof id === "string" && id.length > 0;
}

/** The session if it names a user, otherwise null. */
export function signedInOrNull(value: unknown): SignedInSession | null {
  return hasSession(value) ? value : null;
}
