"use client";

import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { identitySchema, type IdentityInput } from "@/schemas/vault";
import type { IdentitySecret } from "@/types/vault";
import { ItemDialog, ItemDialogShell } from "./item-dialog-shell";
import { TextAreaField, TextField } from "./item-form-fields";
import { useSaveItem } from "./use-save-item";

const EMPTY_VALUES: IdentityInput = {
  name: "",
  fullName: "",
  email: "",
  phone: "",
  address1: "",
  address2: "",
  city: "",
  region: "",
  postalCode: "",
  country: "",
  notes: "",
};

function IdentityForm({
  mode,
  itemId,
  initialValues,
  onClose,
}: {
  mode: "create" | "edit";
  itemId?: string;
  initialValues?: Partial<IdentityInput>;
  onClose: () => void;
}) {
  const { save, serverError, isPending } = useSaveItem({
    type: "IDENTITY",
    mode,
    itemId,
    label: "Identity",
    onClose,
  });
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<IdentityInput>({
    resolver: zodResolver(identitySchema),
    defaultValues: { ...EMPTY_VALUES, ...initialValues },
  });

  const onSubmit = handleSubmit(({ name, ...rest }) => {
    const secret: IdentitySecret = rest;
    save(name, () => secret);
  });

  // autoComplete="off": these are stored in the vault, not in the browser's autofill.
  return (
    <ItemDialogShell
      title={mode === "create" ? "Add identity" : "Edit identity"}
      formId="identity-form"
      onSubmit={onSubmit}
      serverError={serverError}
      isPending={isPending}
    >
      <TextField
        id="identity-name"
        label="Name"
        required
        placeholder="e.g. Personal"
        autoFocus
        error={errors.name?.message}
        {...register("name")}
      />
      <TextField
        id="identity-full-name"
        label="Full name"
        autoComplete="off"
        error={errors.fullName?.message}
        {...register("fullName")}
      />
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField
          id="identity-email"
          label="Email"
          type="email"
          autoComplete="off"
          error={errors.email?.message}
          {...register("email")}
        />
        <TextField
          id="identity-phone"
          label="Phone"
          type="tel"
          autoComplete="off"
          error={errors.phone?.message}
          {...register("phone")}
        />
      </div>
      <TextField
        id="identity-address1"
        label="Address"
        autoComplete="off"
        error={errors.address1?.message}
        {...register("address1")}
      />
      <TextField
        id="identity-address2"
        label="Address line 2"
        autoComplete="off"
        error={errors.address2?.message}
        {...register("address2")}
      />
      <div className="grid grid-cols-2 gap-3">
        <TextField
          id="identity-city"
          label="City"
          autoComplete="off"
          error={errors.city?.message}
          {...register("city")}
        />
        <TextField
          id="identity-region"
          label="State / region"
          autoComplete="off"
          error={errors.region?.message}
          {...register("region")}
        />
        <TextField
          id="identity-postal-code"
          label="Postal code"
          autoComplete="off"
          error={errors.postalCode?.message}
          {...register("postalCode")}
        />
        <TextField
          id="identity-country"
          label="Country"
          autoComplete="off"
          error={errors.country?.message}
          {...register("country")}
        />
      </div>
      <TextAreaField
        id="identity-notes"
        label="Notes"
        placeholder="Optional notes"
        className="[&_textarea]:min-h-14 [&_textarea]:resize-none"
        error={errors.notes?.message}
        {...register("notes")}
      />
    </ItemDialogShell>
  );
}

export function IdentityDialog({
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
  initialValues?: Partial<IdentityInput>;
}) {
  return (
    <ItemDialog open={open} onOpenChange={onOpenChange}>
      {(close) => (
        <IdentityForm mode={mode} itemId={itemId} initialValues={initialValues} onClose={close} />
      )}
    </ItemDialog>
  );
}
