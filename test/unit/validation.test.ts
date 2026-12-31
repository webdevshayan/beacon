import { describe, it, expect } from "vitest";
import {
  hostInput,
  templateInput,
  signUpInput,
  createWorkspaceInput,
  settingsInput,
} from "@/lib/validation";

describe("zod input validation (docs/architecture.md #5)", () => {
  it("normalizes hosts through hostInput", () => {
    const parsed = hostInput.parse("https://WWW.Example.com/path");
    expect(parsed).toBe("example.com");
  });

  it("rejects hosts without a dot or malformed hosts", () => {
    expect(hostInput.safeParse("localhost").success).toBe(false);
    expect(hostInput.safeParse("not a domain").success).toBe(false);
    expect(hostInput.safeParse("").success).toBe(false);
    expect(hostInput.safeParse("a".repeat(300)).success).toBe(false);
  });

  it("requires a template placeholder (#10)", () => {
    expect(templateInput.safeParse("best {category} in {city}").success).toBe(true);
    expect(templateInput.safeParse("best {category} in austin").success).toBe(true);
    expect(templateInput.safeParse("best restaurants in austin").success).toBe(false);
    expect(templateInput.safeParse("").success).toBe(false);
  });

  it("enforces password >= 10 chars", () => {
    expect(signUpInput.safeParse({ email: "a@b.co", password: "short" }).success).toBe(false);
    expect(signUpInput.safeParse({ email: "a@b.co", password: "long-enough-pw" }).success).toBe(true);
    expect(signUpInput.safeParse({ email: "not-an-email", password: "long-enough-pw" }).success).toBe(false);
  });

  it("caps competitors at 5 and queries at 10 on workspace create", () => {
    const base = { name: "ws", host: "acme.com" };
    const five = Array.from({ length: 5 }, (_, i) => ({ host: `c${i}.com` }));
    const six = Array.from({ length: 6 }, (_, i) => ({ host: `c${i}.com` }));
    expect(createWorkspaceInput.safeParse({ ...base, competitors: five, queries: [{ template: "best {category} in {city}", category: "x", city: "y" }] }).success).toBe(true);
    expect(createWorkspaceInput.safeParse({ ...base, competitors: six, queries: [{ template: "best {category} in {city}", category: "x", city: "y" }] }).success).toBe(false);
    const elevenQueries = Array.from({ length: 11 }, () => ({ template: "best {category} in {city}", category: "x", city: "y" }));
    expect(createWorkspaceInput.safeParse({ ...base, competitors: [], queries: elevenQueries }).success).toBe(false);
  });

  it("own domain rejected in createWorkspaceInput shape (semantic guard tested in onboarding)", () => {
    const res = createWorkspaceInput.safeParse({
      name: "ws",
      host: "acme.com",
      competitors: [{ host: "www.acme.com" }], // normalizes to same host
      queries: [{ template: "best {category} in {city}", category: "x", city: "y" }],
    });
    expect(res.success).toBe(true); // schema passes; the tx-level guard rejects
    if (res.success) {
      expect(res.data.competitors[0]?.host).toBe("acme.com");
    }
  });

  it("bounds monthly cap and validates settings", () => {
    expect(settingsInput.safeParse({ monthlyCostCapCents: 2000 }).success).toBe(true);
    expect(settingsInput.safeParse({ monthlyCostCapCents: -5 }).success).toBe(false);
    expect(settingsInput.safeParse({ monthlyCostCapCents: 200000 }).success).toBe(false);
    expect(settingsInput.safeParse({ reportVisibility: "public" }).success).toBe(true);
    expect(settingsInput.safeParse({ reportVisibility: "internal" }).success).toBe(false);
    expect(settingsInput.safeParse({ strongModelEnabled: true }).success).toBe(true);
  });
});
