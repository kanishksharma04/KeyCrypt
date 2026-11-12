"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { generateItemId, getVaultKey } from "@/lib/crypto";
import { createVaultItemAction, updateVaultItemAction } from "@/server/vault-item-actions";
import { useVaultUserId } from "@/providers/vault-user-provider";
import type { VaultItemType } from "@/types/vault";
import { sealItem } from "./item-payload";

/**
 * Encrypt and save an item from one of the item dialogs (create or edit). The
 * id exists before encryption so it can be bound into the AAD, and the name is
 * encrypted together with the secret; the server only gets ciphertext.
 */
export function useSaveItem({
  type,
  mode,
  itemId,
  label,
  onClose,
}: {
  type: VaultItemType;
  mode: "create" | "edit";
  itemId?: string;
  /** For the toasts, e.g. "Payment card" → "Payment card saved". */
  label: string;
  onClose: () => void;
}) {
  const userId = useVaultUserId();
  const [serverError, setServerError] = useState<string>();
  const [isPending, startTransition] = useTransition();

  function save(name: string, buildSecret: () => unknown | Promise<unknown>) {
    setServerError(undefined);
    startTransition(async () => {
      try {
        const key = getVaultKey();
        if (!key) {
          setServerError("Vault is locked. Please unlock and try again.");
          return;
        }
        const id = mode === "create" ? generateItemId() : itemId;
        if (!id) return;
        const secret = await buildSecret();
        const { ciphertext, iv } = await sealItem(key, { id, type, name, secret }, userId);

        const result =
          mode === "create"
            ? await createVaultItemAction({ id, type, ciphertext, iv })
            : await updateVaultItemAction({ id, ciphertext, iv });
        if ("error" in result && result.error) {
          setServerError(result.error);
          return;
        }
        toast.success(`${label} ${mode === "create" ? "saved" : "updated"}`);
        onClose();
      } catch {
        toast.error("Failed to save. Please try again.");
      }
    });
  }

  return { save, serverError, isPending };
}
