import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ queryRaw: vi.fn(), health: vi.fn() }));
vi.mock("@/lib/db", () => ({ db: { $queryRaw: mocks.queryRaw } }));
vi.mock("@/lib/rate-limit", () => ({ rateLimiters: { health: mocks.health } }));

import { GET } from "../route";

const request = (headers: Record<string, string> = {}) =>
  new Request("http://localhost/api/health", { headers });

beforeEach(() => {
  vi.resetAllMocks();
  mocks.health.mockResolvedValue(false);
  mocks.queryRaw.mockResolvedValue([{ "?column?": 1 }]);
});

describe("GET /api/health", () => {
  it('answers 200 {"ok": true}, not cached', async () => {
    const res = await GET(request());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(mocks.queryRaw).toHaveBeenCalledTimes(1);
  });

  it('answers 503 {"ok": false} without error text when the database fails', async () => {
    mocks.queryRaw.mockRejectedValue(
      new Error("Can't reach database server at db.internal.example:5432 (P1001)")
    );
    const res = await GET(request());
    expect(res.status).toBe(503);
    const text = await res.text();
    expect(JSON.parse(text)).toEqual({ ok: false });
    expect(text).not.toMatch(/internal|5432|P1001/);
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("is rate limited per IP, before touching the database", async () => {
    mocks.health.mockResolvedValue(true);
    const res = await GET(request({ "x-forwarded-for": "203.0.113.9" }));
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ ok: false });
    expect(res.headers.get("retry-after")).toBe("60");
    expect(mocks.queryRaw).not.toHaveBeenCalled();
  });

  it("says nothing about versions or hosts", async () => {
    const res = await GET(request());
    expect(Object.keys(await res.json())).toEqual(["ok"]);
    expect(res.headers.get("server")).toBeNull();
  });
});
