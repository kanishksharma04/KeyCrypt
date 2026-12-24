import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { json, unauthorized } from "../respond";

// GET /api/ext/manifest: the vault manifest (ciphertext and counter;
// docs/adr/0003-vault-integrity.md): the extension checks the items it loads
// against it (extension/src/integrity.ts) and updates it when it saves a login. Authenticated by the session cookie; scoped to the session user.

export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  const session = await auth();
  if (!session) return unauthorized();

  const meta = await db.vaultMeta.findUnique({
    where: { userId: session.user.id },
    select: { manifestCiphertext: true, manifestIv: true, manifestCounter: true },
  });
  if (!meta) return json({ error: "No vault yet" }, 404);

  const manifest =
    meta.manifestCiphertext && meta.manifestIv
      ? { ciphertext: meta.manifestCiphertext, iv: meta.manifestIv, counter: meta.manifestCounter }
      : null;
  return json({ manifest });
}
