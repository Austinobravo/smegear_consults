import { describe, expect, it } from "vitest";

import {
  addWorkingMinutes,
  type Calendar,
  DEFAULT_CALENDAR,
  easterSunday,
  holidayOn,
  isQuietTime,
  isWorkingTime,
  nextAllowedTime,
  NIGERIAN_FIXED_HOLIDAYS,
  workingMinutesBetween,
} from "@/modules/follow-ups/calendar";
import { type ApplicationSnapshot, wantedFollowUps } from "@/modules/follow-ups/conditions";
import { CONFIGURABLE_KINDS, KIND, KINDS } from "@/modules/follow-ups/kinds";

/** An instant given in Lagos time (UTC+1). */
const lagos = (local: string) => new Date(`${local}+01:00`);
const holidays = NIGERIAN_FIXED_HOLIDAYS.map((h) => ({ date: `2000-${h.monthDay}`, name: h.name, recurring: true }));
const calendar: Calendar = { settings: DEFAULT_CALENDAR, holidays };

describe("business calendar", () => {
  it("counts only working hours: two hours from Friday 16:30 is Monday 09:30", () => {
    expect(addWorkingMinutes(lagos("2027-01-08T16:30:00"), 120, calendar)).toEqual(lagos("2027-01-11T09:30:00"));
  });

  it("starts the count at opening time, and spans days", () => {
    expect(addWorkingMinutes(lagos("2027-01-11T06:00:00"), 60, calendar)).toEqual(lagos("2027-01-11T09:00:00"));
    // A full working day (9 hours) from Monday 12:00 is Tuesday 12:00.
    expect(addWorkingMinutes(lagos("2027-01-11T12:00:00"), 9 * 60, calendar)).toEqual(lagos("2027-01-12T12:00:00"));
  });

  it("skips public holidays: New Year's Day pushes Thursday evening's work to Monday", () => {
    expect(addWorkingMinutes(lagos("2026-12-31T16:00:00"), 120, calendar)).toEqual(lagos("2027-01-04T09:00:00"));
    expect(holidayOn(Date.UTC(2027, 0, 1), holidays)).toBe("New Year's Day");
    expect(holidayOn(Date.UTC(2027, 5, 12), holidays)).toBe("Democracy Day");
  });

  it("computes Good Friday and Easter Monday every year", () => {
    expect(new Date(easterSunday(2026)).toISOString().slice(0, 10)).toBe("2026-04-05");
    expect(new Date(easterSunday(2027)).toISOString().slice(0, 10)).toBe("2027-03-28");
    expect(holidayOn(Date.UTC(2027, 2, 26), [])).toBe("Good Friday");
    expect(holidayOn(Date.UTC(2027, 2, 29), [])).toBe("Easter Monday");
    expect(isWorkingTime(lagos("2027-03-29T10:00:00"), calendar)).toBe(false);
    expect(isWorkingTime(lagos("2027-03-30T10:00:00"), calendar)).toBe(true);
  });

  it("honours a one-off holiday an admin added (for example Eid)", () => {
    const withEid: Calendar = { ...calendar, holidays: [...holidays, { date: "2027-03-10", name: "Eid-el-Fitr", recurring: false }] };
    expect(isWorkingTime(lagos("2027-03-10T10:00:00"), withEid)).toBe(false);
    expect(isWorkingTime(lagos("2028-03-10T10:00:00"), withEid)).toBe(true);
  });

  it("measures working minutes between two instants", () => {
    expect(workingMinutesBetween(lagos("2027-01-08T16:00:00"), lagos("2027-01-11T09:00:00"), calendar)).toBe(120);
    expect(workingMinutesBetween(lagos("2027-01-11T09:00:00"), lagos("2027-01-08T16:00:00"), calendar)).toBe(0);
  });

  it("follows a calendar with Saturday working and different hours", () => {
    const saturday: Calendar = { settings: { ...DEFAULT_CALENDAR, workDays: [1, 2, 3, 4, 5, 6], openMinute: 9 * 60, closeMinute: 13 * 60 }, holidays: [] };
    expect(addWorkingMinutes(lagos("2027-01-08T12:30:00"), 60, saturday)).toEqual(lagos("2027-01-09T09:30:00"));
  });

  it("keeps applicants' reminders out of quiet hours (20:00 to 08:00)", () => {
    expect(isQuietTime(lagos("2027-01-11T21:00:00"), calendar)).toBe(true);
    expect(isQuietTime(lagos("2027-01-11T07:59:00"), calendar)).toBe(true);
    expect(isQuietTime(lagos("2027-01-11T08:00:00"), calendar)).toBe(false);
    expect(nextAllowedTime(lagos("2027-01-11T22:00:00"), calendar)).toEqual(lagos("2027-01-12T08:00:00"));
    expect(nextAllowedTime(lagos("2027-01-11T06:00:00"), calendar)).toEqual(lagos("2027-01-11T08:00:00"));
    const noon = lagos("2027-01-11T12:00:00");
    expect(nextAllowedTime(noon, calendar)).toBe(noon);
  });
});

const now = lagos("2027-01-11T12:00:00");
const ago = (hours: number) => new Date(now.getTime() - hours * 3_600_000);
const app = (overrides: Partial<ApplicationSnapshot> = {}): ApplicationSnapshot => ({
  id: "a",
  status: "SUBMITTED",
  serviceId: "s",
  assignedAdminId: null,
  applicantUserId: "u",
  apiClientId: null,
  createdByAdminId: null,
  deleted: false,
  createdAt: ago(100),
  draftSavedAt: null,
  waitingOn: "STAFF",
  waitingOnSince: ago(10),
  authorityExpectedAt: null,
  statusSince: ago(10),
  conversation: null,
  ...overrides,
});
const kinds = (snapshot: ApplicationSnapshot) => wantedFollowUps(snapshot, now).map((w) => w.kind).sort();

describe("follow-up conditions", () => {
  it("reminds a customer about their own recent draft, never a partner's or a staff draft, nor an old one", () => {
    expect(kinds(app({ status: "DRAFT", waitingOn: "NONE", draftSavedAt: ago(5) }))).toEqual(["DRAFT_INACTIVE"]);
    expect(wantedFollowUps(app({ status: "DRAFT", draftSavedAt: ago(5) }), now)[0]!.startedAt).toEqual(ago(5));
    expect(kinds(app({ status: "DRAFT", apiClientId: "p" }))).toEqual([]);
    expect(kinds(app({ status: "DRAFT", createdByAdminId: "staff" }))).toEqual([]);
    expect(kinds(app({ status: "DRAFT", draftSavedAt: ago(31 * 24) }))).toEqual([]);
  });

  it("asks for an owner, then a review", () => {
    expect(kinds(app())).toEqual(["UNASSIGNED"]);
    expect(kinds(app({ assignedAdminId: "staff" }))).toEqual(["REVIEW_PENDING"]);
    expect(kinds(app({ assignedAdminId: "staff", status: "RESUBMITTED" }))).toEqual(["REVIEW_PENDING"]);
    expect(kinds(app({ assignedAdminId: "staff", status: "UNDER_REVIEW" }))).toEqual(["APPLICATION_IDLE"]);
  });

  it("waits on the applicant when action is needed, with one nudge at a time", () => {
    const actionNeeded = app({ assignedAdminId: "staff", status: "ACTION_REQUIRED", waitingOn: "CUSTOMER", conversation: { status: "OPEN", awaiting: "CUSTOMER", lastStaffMessageAt: ago(3), firstUnansweredAt: null } });
    expect(kinds(actionNeeded)).toEqual(["CUSTOMER_ACTION"]);
    const question = app({ assignedAdminId: "staff", status: "UNDER_REVIEW", conversation: { status: "OPEN", awaiting: "CUSTOMER", lastStaffMessageAt: ago(3), firstUnansweredAt: null } });
    expect(kinds(question)).toEqual(["APPLICATION_IDLE", "CUSTOMER_REPLY"]);
    expect(wantedFollowUps(question, now).find((w) => w.kind === "CUSTOMER_REPLY")!.startedAt).toEqual(ago(3));
    // Partner applicants are never reminded by us.
    expect(kinds({ ...question, apiClientId: "p", applicantUserId: null })).toEqual(["APPLICATION_IDLE"]);
  });

  it("starts the unanswered-message clock at the first message since staff last wrote", () => {
    const waiting = app({ assignedAdminId: "staff", status: "UNDER_REVIEW", conversation: { status: "OPEN", awaiting: "STAFF", lastStaffMessageAt: ago(9), firstUnansweredAt: ago(2) } });
    expect(wantedFollowUps(waiting, now).find((w) => w.kind === "UNANSWERED_MESSAGE")!.startedAt).toEqual(ago(2));
    expect(kinds({ ...waiting, conversation: { ...waiting.conversation!, status: "RESOLVED" } })).toEqual(["APPLICATION_IDLE"]);
  });

  it("moves to the agency's clock while filed, due on the expected date", () => {
    const expected = new Date(now.getTime() + 5 * 86_400_000);
    const filed = app({ assignedAdminId: "staff", status: "UNDER_REVIEW", waitingOn: "AUTHORITY", waitingOnSince: ago(1), authorityExpectedAt: expected });
    const wanted = wantedFollowUps(filed, now);
    expect(wanted.map((w) => w.kind)).toEqual(["AUTHORITY_CHECK"]);
    expect(wanted[0]!.dueAt).toEqual(expected);
    expect(wantedFollowUps({ ...filed, authorityExpectedAt: null }, now)[0]!.dueAt).toBeUndefined();
  });

  it("wants nothing for closed or deleted applications", () => {
    for (const status of ["COMPLETED", "REJECTED", "CANCELLED"] as const) expect(kinds(app({ status, waitingOn: "NONE" }))).toEqual([]);
    expect(kinds(app({ deleted: true }))).toEqual([]);
  });

  it("has a definition and sensible defaults for every kind", () => {
    for (const def of KINDS) {
      expect(KIND[def.kind]).toBe(def);
      expect(def.defaults.firstAfterMinutes).toBeGreaterThan(0);
      if (def.party === "customer" && def.kind !== "DRAFT_INACTIVE") expect(def.reminderRule).toMatch(/^reminder\./);
    }
    expect(CONFIGURABLE_KINDS).not.toContain("MANUAL");
    // The brief's starting table.
    expect(KIND.UNASSIGNED.defaults.firstAfterMinutes).toBe(30);
    expect(KIND.CUSTOMER_ACTION.defaults.firstAfterMinutes).toBe(48 * 60);
  });
});
