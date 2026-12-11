import { z } from "@/lib/zod";

/**
 * Validation for authentication forms. Shared by Server Actions, Auth.js
 * providers and the CLI, and safe to import in client components.
 */

export const PASSWORD_MIN = 10;
export const PASSWORD_MAX = 128;

export const emailSchema = z
  .string({ error: "Enter your email address" })
  .trim()
  .toLowerCase()
  .max(254, "Email address is too long")
  .pipe(z.email({ error: "Enter a valid email address" }));

/**
 * Length-based policy (NIST SP 800-63B): at least 10 characters, no forced
 * character classes. Obvious choices are rejected.
 */
export const newPasswordSchema = z
  .string({ error: "Enter a password" })
  .min(PASSWORD_MIN, `Use at least ${PASSWORD_MIN} characters`)
  .max(PASSWORD_MAX, `Use at most ${PASSWORD_MAX} characters`)
  .refine((value) => value.trim().length >= PASSWORD_MIN, "Use at least 10 characters that are not spaces")
  .refine((value) => new Set(value).size >= 4, "Choose a password that is harder to guess")
  .refine(
    (value) => !/^(password|smegear|qwerty|123456|abcdef)/i.test(value),
    "Choose a password that is harder to guess",
  );

/** Sign-in accepts any existing password up to the maximum; the policy applies only to new ones. */
const currentPasswordSchema = z.string({ error: "Enter your password" }).min(1, "Enter your password").max(PASSWORD_MAX);

export const registerSchema = z
  .object({
    fullName: z.string({ error: "Enter your full name" }).trim().min(2, "Enter your full name").max(120),
    email: emailSchema,
    phone: z
      .string()
      .trim()
      .max(20)
      .regex(/^\+?[0-9 ()-]{7,20}$/, "Enter a valid phone number")
      .optional()
      .or(z.literal("").transform(() => undefined)),
    password: newPasswordSchema,
    acceptTerms: z.literal(true, { error: "Please accept the privacy notice to continue" }),
  })
  .refine((value) => !value.password.toLowerCase().includes(value.email.split("@")[0]!), {
    path: ["password"],
    message: "Your password should not contain your email address",
  });

export const loginSchema = z.object({ email: emailSchema, password: currentPasswordSchema });

export const forgotPasswordSchema = z.object({ email: emailSchema });

export const resetPasswordSchema = z
  .object({ token: z.string().min(20).max(200), password: newPasswordSchema, confirmPassword: z.string() })
  .refine((value) => value.password === value.confirmPassword, {
    path: ["confirmPassword"],
    message: "The passwords do not match",
  });

export const adminCredentialsSchema = loginSchema;

export const otpSchema = z.object({
  challengeId: z.uuid(),
  code: z
    .string({ error: "Enter the 6-digit code" })
    .trim()
    .regex(/^\d{6}$/, "Enter the 6-digit code from your email"),
});

export type RegisterInput = z.infer<typeof registerSchema>;
