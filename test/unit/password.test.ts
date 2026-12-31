import { describe, it, expect } from "vitest";
import { hashPassword, verifyPassword } from "@/lib/password";

describe("password hashing (scrypt$N$r$p$salt$dk)", () => {
  it("produces the documented scrypt format with recorded parameters", () => {
    const hash = hashPassword("correct horse battery staple");
    const parts = hash.split("$");
    expect(parts).toHaveLength(6);
    expect(parts[0]).toBe("scrypt");
    expect(Number(parts[1])).toBeGreaterThan(0);
    expect(Number(parts[2])).toBeGreaterThan(0);
    expect(Number(parts[3])).toBeGreaterThan(0);
    expect((parts[4] ?? "").length).toBe(32); // 16-byte salt hex
    expect((parts[5] ?? "").length).toBe(128); // 64-byte dk hex
  });

  it("verifies the correct password and rejects wrong ones", () => {
    const hash = hashPassword("hunter2hunter2");
    expect(verifyPassword("hunter2hunter2", hash)).toBe(true);
    expect(verifyPassword("hunter2hunter3", hash)).toBe(false);
    expect(verifyPassword("", hash)).toBe(false);
  });

  it("salts per user: same password yields different hashes", () => {
    expect(hashPassword("same-password")).not.toBe(hashPassword("same-password"));
  });

  it("rejects malformed stored hashes without throwing", () => {
    expect(verifyPassword("x", "garbage")).toBe(false);
    expect(verifyPassword("x", "bcrypt$salt$dk")).toBe(false);
    expect(verifyPassword("x", "scrypt$abc$8$1$zz$00")).toBe(false);
    expect(verifyPassword("x", "scrypt$16384$8$1$$")).toBe(false);
  });
});
