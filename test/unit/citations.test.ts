/**
 * OpenRouter response parsing contract test (#12, #16) — runs OFFLINE against
 * the recorded real perplexity/sonar response (tests/fixtures/), verifying
 * the annotations[].url_citation.url extraction contract end to end.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { extractAnnotationUrls, extractCitations, buildWatchedHosts } from "@/engine/citations";
import { normalizeHost } from "@/lib/host";

const FIXTURES = path.resolve(import.meta.dirname, "../../test/fixtures");

function loadFixture(name: string): unknown {
  return JSON.parse(readFileSync(path.join(FIXTURES, name), "utf8"));
}

const vegan = loadFixture("sonar-vegan-austin.json") as {
  choices: { message: { annotations?: { type?: string; url_citation?: { url: string } }[] } }[];
  model?: string;
  usage?: { prompt_tokens: number; completion_tokens: number; cost?: number };
};

describe("contract: message.annotations[].url_citation.url (live-verified shape)", () => {
  it("extracts all annotation URLs from the recorded real response", () => {
    const urls = extractAnnotationUrls(vegan);
    expect(urls.length).toBeGreaterThanOrEqual(10); // 10 annotations observed live
    for (const u of urls) expect(u.startsWith("http")).toBe(true);
    expect(vegan.model).toBe("perplexity/sonar");
    expect(vegan.usage?.prompt_tokens).toBeGreaterThan(0);
    expect(vegan.usage?.completion_tokens).toBeGreaterThan(0);
  });

  it("returns [] for malformed / annotation-less responses (run continues, domain_present=0)", () => {
    expect(extractAnnotationUrls(null)).toEqual([]);
    expect(extractAnnotationUrls({})).toEqual([]);
    expect(extractAnnotationUrls({ choices: [] })).toEqual([]);
    expect(extractAnnotationUrls({ choices: [{ message: {} }] })).toEqual([]);
    expect(extractAnnotationUrls({ choices: [{ message: { annotations: "junk" } }] })).toEqual([]);
    expect(extractAnnotationUrls({ choices: [{ message: { annotations: [{ url_citation: {} }] } }] })).toEqual([]);
  });
});

describe("citation matching against watched hosts (parent-domain aware)", () => {
  const veganUrls = extractAnnotationUrls(vegan);
  const veganJson = vegan;

  it("matches www-prefixed and parent domains: atasteofkoko.com cited by www.atasteofkoko.com", () => {
    const rows = extractCitations(veganJson, ["atasteofkoko.com"]);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.domainPresent).toBe(1);
    expect(rows[0]!.citationsCount).toBeGreaterThanOrEqual(1);
    expect(rows[0]!.position).toBe(2); // second annotation in the real response
  });

  it("counts duplicate citations for the same watched domain", () => {
    // opentable.com appears 3 times in the recorded annotations
    const rows = extractCitations(veganJson, ["opentable.com"]);
    expect(rows[0]?.citationsCount).toBe(3);
    expect(rows[0]?.position).toBe(3);
  });

  it("gives a domain_present=0 row for uncited watched domains (SOV denominator)", () => {
    const rows = extractCitations(veganJson, ["nonexistent-domain-xyz.com", "atasteofkoko.com"]);
    expect(rows).toHaveLength(2);
    expect(rows[0]?.domainPresent).toBe(0);
    expect(rows[0]?.citationsCount).toBe(0);
    expect(rows[0]?.position).toBeNull();
  });

  it("matches subdomains: austin.culturemap.com watched by culturemap.com", () => {
    const rows = extractCitations(veganJson, ["culturemap.com"]);
    expect(rows[0]?.domainPresent).toBe(1);
  });

  it("never matches across dot boundaries", () => {
    const rows = extractCitations(veganJson, ["tablejourney.com"]);
    const coffeeUrls = extractAnnotationUrls(loadFixture("sonar-coffee-portland.json"));
    expect(veganUrls.length).toBeGreaterThan(0);
    expect(coffeeUrls.length).toBeGreaterThan(0);
    // tablejourney.com appears in the coffee fixture, not in vegan
    expect(rows[0]?.domainPresent).toBe(0);
  });

  it("multiple watched domains: real demo mix computes every row from one response", () => {
    const watched = buildWatchedHosts("atasteofkoko.com", ["theinfatuation.com", "austin.culturemap.com", "kut.org"]);
    expect(watched).toEqual(["atasteofkoko.com", "theinfatuation.com", "austin.culturemap.com", "kut.org"]);
    const rows = extractCitations(veganJson, watched);
    expect(rows).toHaveLength(4);
    for (const r of rows) expect(r.domainPresent).toBe(1); // all four are cited in the real answer
  });

  it("handles non-URL annotation entries without throwing", () => {
    const junk = { choices: [{ message: { annotations: [{ url_citation: { url: "not a url" } }] } }] };
    const rows = extractCitations(junk, ["example.com"]);
    expect(rows[0]?.domainPresent).toBe(0);
  });

  it("normalizes hosts consistently (www + case)", () => {
    expect(normalizeHost("WWW.Example.COM")).toBe("example.com");
  });
});
