import { describe, it, expect } from "vitest";
import { normalizeHost, hostMatches, isPlausibleHost } from "@/lib/host";

describe("host normalization (docs/data-model.md #1)", () => {
  it("strips scheme, www, path, port, trailing dot; lowercases", () => {
    expect(normalizeHost("https://www.Acme.com/some/path?x=1")).toBe("acme.com");
    expect(normalizeHost("WWW.ACME.COM.")).toBe("acme.com");
    expect(normalizeHost("https://acme.com:8080")).toBe("acme.com");
    expect(normalizeHost("  http://user:pass@sub.ACME.com/  ")).toBe("sub.acme.com");
    expect(normalizeHost("acme.com")).toBe("acme.com");
  });
});

describe("host matching — parent-domain semantics (docs/run-engine.md #1.3)", () => {
  it("matches exact bare host", () => {
    expect(hostMatches("acme.com", "acme.com")).toBe(true);
  });
  it("matches subdomain against parent", () => {
    expect(hostMatches("sub.acme.com", "acme.com")).toBe(true);
    expect(hostMatches("deep.sub.acme.com", "acme.com")).toBe(true);
    expect(hostMatches("www.acme.com", "acme.com")).toBe(true);
  });
  it("never matches across a dot boundary", () => {
    expect(hostMatches("notacme.com", "acme.com")).toBe(false);
    expect(hostMatches("acme.com.evil.io", "acme.com")).toBe(false);
    expect(hostMatches("acme.org", "acme.com")).toBe(false);
  });
  it("handles www-prefixed candidates against parent domains", () => {
    expect(hostMatches("www.sub.acme.com", "acme.com")).toBe(true);
  });
});

describe("plausible host validation", () => {
  it("accepts DNS-shaped hosts and rejects junk", () => {
    expect(isPlausibleHost("acme.com")).toBe(true);
    expect(isPlausibleHost("my-shop.co.uk")).toBe(true);
    expect(isPlausibleHost("acme")).toBe(false);
    expect(isPlausibleHost("-bad.com")).toBe(false);
    expect(isPlausibleHost("")).toBe(false);
  });
});
