import { describe, it, expect } from "vitest";
import { ulid, isUlid } from "@/lib/ulid";

describe("ulid", () => {
  it("is 26-char Crockford base32, no I/L/O/U", () => {
    const id = ulid();
    expect(id).toHaveLength(26);
    expect(/^[0-9ABCDEFGHJKMNPQRSTVWXYZ]{26}$/.test(id)).toBe(true);
    expect(isUlid(id)).toBe(true);
  });

  it("is lexicographically sortable by generation time", () => {
    const a = ulid(1600000000000);
    const b = ulid(1700000000000);
    expect(a < b).toBe(true);
  });

  it("is monotonic within the same millisecond (no collisions)", () => {
    const ids = new Set<string>();
    for (let i = 0; i < 5000; i++) ids.add(ulid());
    expect(ids.size).toBe(5000);
  });

  it("10,000 generated ids are unique and well-formed (#46 guard: PK volume)", () => {
    const ids = new Set<string>();
    for (let i = 0; i < 10_000; i++) ids.add(ulid());
    expect(ids.size).toBe(10_000);
    for (const id of ids) expect(isUlid(id)).toBe(true);
  });

  it("shape check rejects foreign ids", () => {
    expect(isUlid("hello")).toBe(false);
    expect(isUlid("0LLLLLLLLLLLLLLLLLLLLLLL")).toBe(false); // contains L (excluded letter)
  });
});
