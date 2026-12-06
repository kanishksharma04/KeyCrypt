import { describe, expect, it } from "vitest";
import { GET } from "@/app/api/health/route";

// Against the real test database: SELECT 1 through Prisma.
describe("GET /api/health (database)", () => {
  it("reaches the database", async () => {
    const res = await GET(new Request("http://localhost/api/health"));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(res.headers.get("cache-control")).toBe("no-store");
  });
});
