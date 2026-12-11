import { z } from "@/lib/zod";

import { SERVICE_SLUGS } from "@/registration-engine/catalogue";

import { emailSchema } from "../authentication/auth.schema";

/** The public contact form. `website` is a honeypot: people never see it, so it must stay empty. */
export const contactSchema = z.object({
  name: z.string().trim().min(2, "Enter your name.").max(120, "Keep your name under 120 characters."),
  email: emailSchema,
  phone: z
    .string()
    .trim()
    .max(30, "Enter a shorter phone number.")
    .regex(/^[+\d\s()-]*$/, "Use digits, spaces and + only.")
    .optional()
    .transform((value) => value || undefined),
  service: z
    .union([z.enum(SERVICE_SLUGS), z.literal("")])
    .optional()
    .transform((value) => value || undefined),
  message: z
    .string()
    .trim()
    .min(10, "Tell us a little more (at least 10 characters).")
    .max(3000, "Keep your message under 3,000 characters."),
  website: z.string().optional(),
});

export type ContactInput = z.output<typeof contactSchema>;
