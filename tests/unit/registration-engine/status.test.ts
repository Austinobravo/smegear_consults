import { describe, expect, it } from "vitest";

import { APPLICATION_STATUSES, canTransition, isTerminal, STATUS_TRANSITIONS } from "@/registration-engine/status";

describe("status transitions", () => {
  it("follows the documented workflow", () => {
    expect(canTransition("DRAFT", "SUBMITTED")).toBe(true);
    expect(canTransition("SUBMITTED", "UNDER_REVIEW")).toBe(true);
    expect(canTransition("UNDER_REVIEW", "ACTION_REQUIRED")).toBe(true);
    expect(canTransition("ACTION_REQUIRED", "RESUBMITTED")).toBe(true);
    expect(canTransition("RESUBMITTED", "UNDER_REVIEW")).toBe(true);
    expect(canTransition("UNDER_REVIEW", "APPROVED")).toBe(true);
    expect(canTransition("APPROVED", "COMPLETED")).toBe(true);
    expect(canTransition("UNDER_REVIEW", "REJECTED")).toBe(true);
    expect(canTransition("RESUBMITTED", "REJECTED")).toBe(true);
  });

  it("only lets an application be cancelled before review or while waiting on the customer", () => {
    const cancellable = APPLICATION_STATUSES.filter((s) => canTransition(s, "CANCELLED"));
    expect(cancellable).toEqual(["DRAFT", "SUBMITTED", "ACTION_REQUIRED"]);
  });

  it("forbids skipping review and leaving final states", () => {
    expect(canTransition("DRAFT", "APPROVED")).toBe(false);
    expect(canTransition("SUBMITTED", "COMPLETED")).toBe(false);
    expect(canTransition("COMPLETED", "UNDER_REVIEW")).toBe(false);
    expect(APPLICATION_STATUSES.filter(isTerminal)).toEqual(["REJECTED", "COMPLETED", "CANCELLED"]);
  });

  it("covers every status and never loops to itself", () => {
    expect(Object.keys(STATUS_TRANSITIONS).sort()).toEqual([...APPLICATION_STATUSES].sort());
    for (const status of APPLICATION_STATUSES) expect(canTransition(status, status)).toBe(false);
  });
});
