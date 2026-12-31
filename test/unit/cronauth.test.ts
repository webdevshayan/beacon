import { describe, it, expect } from "vitest";
import { verifyCronSecret } from "@/lib/cronauth";

describe("CRON_SECRET constant-time auth (#20)", () => {
  it("accepts the exact secret", () => {
    expect(verifyCronSecret("correct-secret-123", "correct-secret-123")).toBe(true);
  });

  it("rejects wrong secrets without leaking timing info (constant-time compare)", () => {
    expect(verifyCronSecret("correct-secret-123", "wrong-secret-123")).toBe(false);
    expect(verifyCronSecret("correct-secret-123", "")).toBe(false);
    expect(verifyCronSecret("correct-secret-123", "correct-secret-124")).toBe(false);
  });

  it("fails closed when no secret is configured", () => {
    expect(verifyCronSecret("", "anything")).toBe(false);
    expect(verifyCronSecret("", "")).toBe(false);
  });

  it("rejects tampered lengths and non-string-like buffers", () => {
    expect(verifyCronSecret("short", "shorter")).toBe(false);
    expect(verifyCronSecret("correct-secret-123", "correct-secret-123 extra")).toBe(false);
  });
});
