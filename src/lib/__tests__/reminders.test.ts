import { describe, expect, it } from "vitest";
import {
  EXPORT_REMINDER_DAYS,
  exportReminderDismissKey,
  showExportReminder,
  showRecoveryReminder,
} from "../reminders";

const NOW = Date.parse("2026-11-22T12:00:00Z");
const DAY = 24 * 60 * 60 * 1000;
const daysAgo = (d: number) => NOW - d * DAY;

describe("showRecoveryReminder", () => {
  it("shows until a recovery key exists and its saving was confirmed", () => {
    expect(showRecoveryReminder("missing")).toBe(true);
    expect(showRecoveryReminder("unconfirmed")).toBe(true);
    expect(showRecoveryReminder("ok")).toBe(false);
  });
});

describe("showExportReminder", () => {
  it("shows when there has never been an encrypted export", () => {
    expect(showExportReminder({ lastExportAt: null, dismissedAt: null, now: NOW })).toBe(true);
  });

  it("hides for 90 days after an export, then shows again", () => {
    const at = (d: number) => new Date(daysAgo(d)).toISOString();
    expect(showExportReminder({ lastExportAt: at(10), dismissedAt: null, now: NOW })).toBe(false);
    expect(
      showExportReminder({
        lastExportAt: at(EXPORT_REMINDER_DAYS - 1),
        dismissedAt: null,
        now: NOW,
      })
    ).toBe(false);
    expect(
      showExportReminder({ lastExportAt: at(EXPORT_REMINDER_DAYS), dismissedAt: null, now: NOW })
    ).toBe(true);
  });

  it("stays dismissed for 90 days, then comes back", () => {
    expect(
      showExportReminder({ lastExportAt: null, dismissedAt: String(daysAgo(30)), now: NOW })
    ).toBe(false);
    expect(
      showExportReminder({ lastExportAt: null, dismissedAt: String(daysAgo(91)), now: NOW })
    ).toBe(true);
  });

  it("ignores a dismissal time that is garbage or in the future", () => {
    expect(showExportReminder({ lastExportAt: null, dismissedAt: "soon", now: NOW })).toBe(true);
    expect(
      showExportReminder({ lastExportAt: null, dismissedAt: String(NOW + DAY), now: NOW })
    ).toBe(true);
  });

  it("keys the dismissal per user", () => {
    expect(exportReminderDismissKey("u1")).not.toBe(exportReminderDismissKey("u2"));
  });
});
