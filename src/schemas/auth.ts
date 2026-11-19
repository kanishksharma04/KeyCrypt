import { z } from "zod";
import { strongPasswordRules } from "./password";

// Account passwords use the shared strength rule (src/schemas/password.ts), which is
// async: parse signUpSchema and resetPasswordSchema with safeParseAsync.
const passwordRules = strongPasswordRules;

/**
 * Emails are trimmed and lower-cased, so an account's email matches however it
 * is typed (lookups are also case-insensitive; see src/lib/user-email.ts).
 */
export const emailSchema = z.string().trim().toLowerCase().email("Invalid email address");

export const signInSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, "Password is required"),
});

export const signUpSchema = z
  .object({
    name: z.string().min(2, "At least 2 characters").max(64, "Maximum 64 characters"),
    email: emailSchema,
    password: passwordRules,
    confirmPassword: z.string(),
    /** Only when the instance requires one (SIGNUPS=invite, src/lib/signups.ts). */
    inviteCode: z.string().max(256, "Maximum 256 characters").optional(),
  })
  .refine((d) => d.password === d.confirmPassword, {
    message: "Passwords do not match",
    path: ["confirmPassword"],
  });

export const forgotPasswordSchema = z.object({
  email: emailSchema,
});

export const resetPasswordSchema = z
  .object({
    email: emailSchema,
    token: z.string().min(1),
    password: passwordRules,
    confirmPassword: z.string(),
  })
  .refine((d) => d.password === d.confirmPassword, {
    message: "Passwords do not match",
    path: ["confirmPassword"],
  });

export type SignInInput = z.infer<typeof signInSchema>;
export type SignUpInput = z.infer<typeof signUpSchema>;
export type ForgotPasswordInput = z.infer<typeof forgotPasswordSchema>;
export type ResetPasswordInput = z.infer<typeof resetPasswordSchema>;
