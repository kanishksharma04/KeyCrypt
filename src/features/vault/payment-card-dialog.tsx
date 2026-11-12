"use client";

import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { paymentCardSchema, type PaymentCardInput } from "@/schemas/vault";
import type { PaymentCardSecret } from "@/types/vault";
import { ItemDialog, ItemDialogShell } from "./item-dialog-shell";
import { SecretField, TextAreaField, TextField } from "./item-form-fields";
import { cardBrand, cardDigits, luhnValid, normalizeExpiry } from "./payment-card";
import { useSaveItem } from "./use-save-item";

const EMPTY_VALUES: PaymentCardInput = {
  name: "",
  cardholder: "",
  number: "",
  expiry: "",
  cvv: "",
  notes: "",
};

function PaymentCardForm({
  mode,
  itemId,
  initialValues,
  onClose,
}: {
  mode: "create" | "edit";
  itemId?: string;
  initialValues?: Partial<PaymentCardInput>;
  onClose: () => void;
}) {
  const { save, serverError, isPending } = useSaveItem({
    type: "PAYMENT_CARD",
    mode,
    itemId,
    label: "Payment card",
    onClose,
  });
  const {
    register,
    handleSubmit,
    control,
    formState: { errors },
  } = useForm<PaymentCardInput>({
    resolver: zodResolver(paymentCardSchema),
    defaultValues: { ...EMPTY_VALUES, ...initialValues },
  });

  const number = useWatch({ control, name: "number" });
  const brand = cardBrand(number);
  const digits = cardDigits(number);
  const hint =
    digits.length >= 12 && !luhnValid(number)
      ? "This number doesn't pass the card checksum. Check it for typos."
      : brand
        ? `${brand}`
        : undefined;

  const onSubmit = handleSubmit(({ name, ...card }) => {
    const secret: PaymentCardSecret = {
      ...card,
      number: card.number.trim(),
      // Derived from the number, so it's always consistent with it.
      brand: cardBrand(card.number),
    };
    save(name, () => secret);
  });

  return (
    <ItemDialogShell
      title={mode === "create" ? "Add payment card" : "Edit payment card"}
      formId="card-form"
      onSubmit={onSubmit}
      serverError={serverError}
      isPending={isPending}
    >
      <TextField
        id="card-name"
        label="Name"
        required
        placeholder="e.g. Personal Visa"
        autoFocus
        error={errors.name?.message}
        {...register("name")}
      />
      <TextField
        id="card-cardholder"
        label="Cardholder name"
        autoComplete="off"
        error={errors.cardholder?.message}
        {...register("cardholder")}
      />
      <TextField
        id="card-number"
        label="Card number"
        inputMode="numeric"
        autoComplete="off"
        className="[&_input]:font-mono"
        hint={hint}
        error={errors.number?.message}
        {...register("number")}
      />
      <div className="grid grid-cols-2 gap-3">
        <TextField
          id="card-expiry"
          label="Expiry"
          placeholder="MM/YY"
          autoComplete="off"
          error={errors.expiry?.message}
          {...register("expiry", { setValueAs: (v: string) => normalizeExpiry(v ?? "") })}
        />
        <SecretField
          id="card-cvv"
          label="CVV"
          inputMode="numeric"
          autoComplete="off"
          error={errors.cvv?.message}
          {...register("cvv", { setValueAs: (v: string) => (v ?? "").trim() })}
        />
      </div>
      <TextAreaField
        id="card-notes"
        label="Notes"
        placeholder="Optional notes"
        className="[&_textarea]:min-h-14 [&_textarea]:resize-none"
        error={errors.notes?.message}
        {...register("notes")}
      />
    </ItemDialogShell>
  );
}

export function PaymentCardDialog({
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
  initialValues?: Partial<PaymentCardInput>;
}) {
  return (
    <ItemDialog open={open} onOpenChange={onOpenChange}>
      {(close) => (
        <PaymentCardForm
          mode={mode}
          itemId={itemId}
          initialValues={initialValues}
          onClose={close}
        />
      )}
    </ItemDialog>
  );
}
