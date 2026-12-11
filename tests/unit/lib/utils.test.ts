import { describe, expect, it } from "vitest";

import { isActivePath } from "@/components/shared/nav-links";
import { hasContactDetails } from "@/config/site";
import { cn, formatBytes } from "@/lib/utils";

describe("cn", () => {
  it("merges conflicting Tailwind classes with the last one winning", () => {
    expect(cn("px-2 py-1", "px-4", false, undefined, "text-sm")).toBe("py-1 px-4 text-sm");
  });
});

describe("formatBytes", () => {
  it("formats sizes for people", () => {
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(1536)).toBe("1.5 KB");
    expect(formatBytes(8 * 1024 * 1024)).toBe("8 MB");
    expect(formatBytes(-1)).toBe("0 B");
  });
});

describe("isActivePath", () => {
  it("matches the home route exactly and sections by prefix", () => {
    expect(isActivePath("/", "/")).toBe(true);
    expect(isActivePath("/services", "/")).toBe(false);
    expect(isActivePath("/services/scuml", "/services")).toBe(true);
    expect(isActivePath("/services-extra", "/services")).toBe(false);
  });
});

describe("hasContactDetails", () => {
  it("is false when no channel is configured and true when any is", () => {
    const empty = { email: "", phone: "", whatsapp: "", address: "", hours: "" };
    expect(hasContactDetails(empty)).toBe(false);
    expect(hasContactDetails({ ...empty, phone: "+234 800 000 0000" })).toBe(true);
  });
});
