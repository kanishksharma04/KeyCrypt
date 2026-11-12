"use client";

import { useEffect, useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { sshKeySchema, type SshKeyInput } from "@/schemas/vault";
import type { SshKeySecret } from "@/types/vault";
import { ItemDialog, ItemDialogShell } from "./item-dialog-shell";
import { SecretField, TextAreaField, TextField } from "./item-form-fields";
import { completeSshKey } from "./ssh-key";
import { useSaveItem } from "./use-save-item";

const EMPTY_VALUES: SshKeyInput = {
  name: "",
  privateKey: "",
  publicKey: "",
  passphrase: "",
  notes: "",
};

type Preview = { fingerprint: string; derived: boolean } | { invalid: true } | null;

function SshKeyForm({
  mode,
  itemId,
  initialValues,
  onClose,
}: {
  mode: "create" | "edit";
  itemId?: string;
  initialValues?: Partial<SshKeyInput>;
  onClose: () => void;
}) {
  const { save, serverError, isPending } = useSaveItem({
    type: "SSH_KEY",
    mode,
    itemId,
    label: "SSH key",
    onClose,
  });
  const {
    register,
    handleSubmit,
    control,
    setError,
    formState: { errors },
  } = useForm<SshKeyInput>({
    resolver: zodResolver(sshKeySchema),
    defaultValues: { ...EMPTY_VALUES, ...initialValues },
  });

  // Live fingerprint, computed in the browser as the keys are typed or pasted.
  const [privateKey, publicKey] = useWatch({ control, name: ["privateKey", "publicKey"] });
  const [preview, setPreview] = useState<Preview>(null);
  useEffect(() => {
    let active = true;
    void completeSshKey({ privateKey, publicKey, fingerprint: "", passphrase: "", notes: "" }).then(
      (s) => {
        if (!active) return;
        if (s.fingerprint) {
          setPreview({ fingerprint: s.fingerprint, derived: !publicKey.trim() });
        } else setPreview(publicKey.trim() ? { invalid: true } : null);
      }
    );
    return () => {
      active = false;
    };
  }, [privateKey, publicKey]);

  const onSubmit = handleSubmit(async (data) => {
    const secret = await completeSshKey({ ...data, fingerprint: "" } satisfies SshKeySecret);
    if (data.publicKey.trim() && !secret.fingerprint) {
      setError("publicKey", {
        message: "Not an SSH public key (e.g. “ssh-ed25519 AAAA… you@host”)",
      });
      return;
    }
    if (!data.privateKey.trim() && !secret.publicKey) {
      setError("privateKey", { message: "Add a private key or a public key" });
      return;
    }
    const { name, ...rest } = data;
    save(name, () => ({ ...rest, publicKey: secret.publicKey, fingerprint: secret.fingerprint }));
  });

  return (
    <ItemDialogShell
      title={mode === "create" ? "Add SSH key" : "Edit SSH key"}
      formId="ssh-form"
      onSubmit={onSubmit}
      serverError={serverError}
      isPending={isPending}
    >
      <TextField
        id="ssh-name"
        label="Name"
        required
        placeholder="e.g. Work laptop"
        autoFocus
        error={errors.name?.message}
        {...register("name")}
      />
      <TextAreaField
        id="ssh-private-key"
        label="Private key"
        placeholder="-----BEGIN OPENSSH PRIVATE KEY-----"
        className="[&_textarea]:font-mono [&_textarea]:text-xs"
        spellCheck={false}
        autoComplete="off"
        rows={5}
        error={errors.privateKey?.message}
        {...register("privateKey")}
      />
      <TextAreaField
        id="ssh-public-key"
        label="Public key"
        placeholder="ssh-ed25519 AAAA… you@host"
        hint="Leave empty to read it from an OpenSSH private key."
        className="[&_textarea]:font-mono [&_textarea]:text-xs"
        spellCheck={false}
        autoComplete="off"
        rows={2}
        error={errors.publicKey?.message}
        {...register("publicKey")}
      />
      <p className="text-muted-foreground text-xs" aria-live="polite" data-testid="ssh-fingerprint">
        {preview === null
          ? "The fingerprint appears here once there is a public key."
          : "invalid" in preview
            ? "That public key can't be read."
            : `Fingerprint: ${preview.fingerprint}${preview.derived ? " (from the private key)" : ""}`}
      </p>
      <SecretField
        id="ssh-passphrase"
        label="Passphrase"
        autoComplete="off"
        error={errors.passphrase?.message}
        {...register("passphrase")}
      />
      <TextAreaField
        id="ssh-notes"
        label="Notes"
        placeholder="Optional notes"
        className="[&_textarea]:min-h-14 [&_textarea]:resize-none"
        error={errors.notes?.message}
        {...register("notes")}
      />
    </ItemDialogShell>
  );
}

export function SshKeyDialog({
  open,
  onOpenChange,
  mode,
  itemId,
  initialValues,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mode: "create" | "edit";
  itemId?: string;
  initialValues?: Partial<SshKeyInput>;
}) {
  return (
    <ItemDialog open={open} onOpenChange={onOpenChange}>
      {(close) => (
        <SshKeyForm mode={mode} itemId={itemId} initialValues={initialValues} onClose={close} />
      )}
    </ItemDialog>
  );
}
