"use client";

import { useEffect } from "react";
import { useVaultUserId } from "@/providers/vault-user-provider";
import { ensureSigningKey } from "./sharing";

/**
 * After an unlock, give a sharing key pair made before signed shares its
 * signing key (src/features/vault/sharing.ts). Best effort: sharing still
 * works, and the next share or unlock tries again.
 */
export function SigningKeyCheck() {
  const userId = useVaultUserId();
  useEffect(() => {
    void ensureSigningKey(userId).catch(() => {});
  }, [userId]);
  return null;
}
