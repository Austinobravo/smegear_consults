import { describe, expect, it } from "vitest";

import { contactSchema } from "@/modules/contact/contact.schema";

const valid = { name: "Amina Bello", email: "Amina@Example.com", message: "Please call me about NAFDAC." };

describe("contactSchema", () => {
  it("accepts a valid message and normalises optional fields", () => {
    const parsed = contactSchema.parse({ ...valid, phone: "", service: "" });
    expect(parsed.email).toBe("amina@example.com");
    expect(parsed.phone).toBeUndefined();
    expect(parsed.service).toBeUndefined();
  });

  it("rejects unknown services, short messages and odd phone numbers", () => {
    expect(contactSchema.safeParse({ ...valid, service: "not-a-service" }).success).toBe(false);
    expect(contactSchema.safeParse({ ...valid, message: "hi" }).success).toBe(false);
    expect(contactSchema.safeParse({ ...valid, phone: "call me maybe" }).success).toBe(false);
    expect(contactSchema.safeParse({ ...valid, message: "x".repeat(3001) }).success).toBe(false);
  });
});
