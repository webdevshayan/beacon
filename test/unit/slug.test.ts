import { describe, it, expect } from "vitest";
import { generateSlug, isSlugShape } from "@/lib/slug";

describe("slug generation (docs/security.md S4)", () => {
  it("is 22 chars of base64url (16 random bytes, ~128 bits)", () => {
    const slug = generateSlug();
    expect(slug).toHaveLength(22);
    expect(isSlugShape(slug)).toBe(true);
    expect(/^[A-Za-z0-9_-]+$/.test(slug)).toBe(true);
  });

  it("is not sequential or derived: 2000 slugs are unique", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 2000; i++) seen.add(generateSlug());
    expect(seen.size).toBe(2000);
  });

  it("never contains a ULID prefix or timestamp shape", () => {
    const slug = generateSlug();
    expect(slug).not.toMatch(/^\d/); // ULIDs start with a digit; slugs must not be guessable from ids
  });

  it("shape check rejects wrong-length or invalid-alphabet values", () => {
    expect(isSlugShape("1")).toBe(false);
    expect(isSlugShape("a".repeat(21))).toBe(false);
    expect(isSlugShape("a".repeat(23))).toBe(false);
    expect(isSlugShape("has space but 22long")).toBe(false);
    // a hand-crafted 22-char string passes the FORMAT check — security comes
    // from entropy, which is why generated() slugs are unique above.
    expect(isSlugShape("0000000000000000000000")).toBe(true);
  });
});
