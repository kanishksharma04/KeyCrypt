import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AUDIT_RETENTION_DEFAULT_DAYS,
  auditRetentionDays,
  parseAuditRetentionDays,
} from "../audit-retention";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("auditRetentionDays", () => {
  it("defaults to 180 days when unset or empty", () => {
    expect(AUDIT_RETENTION_DEFAULT_DAYS).toBe(180);
    vi.stubEnv("AUDIT_RETENTION_DAYS", "");
    expect(auditRetentionDays()).toBe(180);
    expect(auditRetentionDays(undefined)).toBe(180);
  });

  it("reads AUDIT_RETENTION_DAYS per call", () => {
    vi.stubEnv("AUDIT_RETENTION_DAYS", "30");
    expect(auditRetentionDays()).toBe(30);
    vi.stubEnv("AUDIT_RETENTION_DAYS", "365");
    expect(auditRetentionDays()).toBe(365);
  });

  it("accepts 7 to 365 only", () => {
    expect(parseAuditRetentionDays("7")).toBe(7);
    expect(parseAuditRetentionDays("6")).toBeNull();
    expect(parseAuditRetentionDays("366")).toBeNull();
  });

  it("throws without echoing a malformed value", () => {
    expect(() => auditRetentionDays("forever")).toThrow(
      "AUDIT_RETENTION_DAYS must be a whole number of days from 7 to 365"
    );
    expect(() => auditRetentionDays("forever")).not.toThrow(/forever/);
  });
});
