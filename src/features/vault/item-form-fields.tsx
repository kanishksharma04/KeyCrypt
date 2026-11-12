"use client";

import { useState, type ComponentProps } from "react";
import { Eye, EyeOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { FieldError } from "@/features/auth/field-error";
import { cn } from "@/lib/utils";

// Labelled fields for the item dialogs (SSH key, payment card, identity).

interface FieldProps {
  id: string;
  label: string;
  required?: boolean;
  error?: string;
  hint?: string;
  className?: string;
}

function describedBy(id: string, error?: string, hint?: string): string | undefined {
  return [error && `${id}-error`, hint && `${id}-hint`].filter(Boolean).join(" ") || undefined;
}

function Label({ id, label, required }: Pick<FieldProps, "id" | "label" | "required">) {
  return (
    <label htmlFor={id} className="text-sm font-medium">
      {label} {required && <span aria-hidden="true">*</span>}
    </label>
  );
}

function Hint({ id, hint }: { id: string; hint?: string }) {
  return hint ? (
    <p id={`${id}-hint`} className="text-muted-foreground text-xs">
      {hint}
    </p>
  ) : null;
}

/** A text input with its label, hint and error. `inputProps` takes register(...). */
export function TextField({
  id,
  label,
  required,
  error,
  hint,
  className,
  ...inputProps
}: FieldProps & Omit<ComponentProps<typeof Input>, "id">) {
  return (
    <div className={cn("space-y-1", className)}>
      <Label id={id} label={label} required={required} />
      <Input
        id={id}
        aria-invalid={!!error}
        aria-describedby={describedBy(id, error, hint)}
        {...inputProps}
      />
      <Hint id={id} hint={hint} />
      <FieldError id={`${id}-error`} message={error} />
    </div>
  );
}

/** A masked input with a show/hide button (card number, CVV, passphrase). */
export function SecretField({
  id,
  label,
  required,
  error,
  hint,
  className,
  ...inputProps
}: FieldProps & Omit<ComponentProps<typeof Input>, "id" | "type">) {
  const [shown, setShown] = useState(false);
  return (
    <div className={cn("space-y-1", className)}>
      <Label id={id} label={label} required={required} />
      <div className="relative">
        <Input
          id={id}
          type={shown ? "text" : "password"}
          className="pr-9"
          aria-invalid={!!error}
          aria-describedby={describedBy(id, error, hint)}
          {...inputProps}
        />
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className="absolute top-1/2 right-1 -translate-y-1/2"
          onClick={() => setShown((v) => !v)}
          aria-label={shown ? `Hide ${label.toLowerCase()}` : `Show ${label.toLowerCase()}`}
        >
          {shown ? (
            <EyeOff className="size-3.5" aria-hidden="true" />
          ) : (
            <Eye className="size-3.5" aria-hidden="true" />
          )}
        </Button>
      </div>
      <Hint id={id} hint={hint} />
      <FieldError id={`${id}-error`} message={error} />
    </div>
  );
}

/** A multi-line field (notes, keys). */
export function TextAreaField({
  id,
  label,
  required,
  error,
  hint,
  className,
  ...textareaProps
}: FieldProps & Omit<ComponentProps<typeof Textarea>, "id">) {
  return (
    <div className={cn("space-y-1", className)}>
      <Label id={id} label={label} required={required} />
      <Textarea
        id={id}
        aria-invalid={!!error}
        aria-describedby={describedBy(id, error, hint)}
        {...textareaProps}
      />
      <Hint id={id} hint={hint} />
      <FieldError id={`${id}-error`} message={error} />
    </div>
  );
}
