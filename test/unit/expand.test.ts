import { describe, it, expect } from "vitest";
import { expandQueries, expandTemplate, type QueryRow } from "@/engine/expand";

function row(partial: Partial<QueryRow>): QueryRow {
  return {
    id: "q1",
    template: "best {category} in {city}",
    category: "vegan restaurants",
    city: "austin",
    active: 1,
    ...partial,
  };
}

describe("template expansion (docs/run-engine.md #1.1)", () => {
  it("expands both placeholders deterministically", () => {
    expect(expandTemplate("best {category} in {city}", "coffee", "portland")).toBe("best coffee in portland");
    expect(expandTemplate("best {category} in {city}", "coffee", "portland")).toBe(
      expandTemplate("best {category} in {city}", "coffee", "portland"),
    );
  });

  it("template without {category} ignores missing category", () => {
    expect(expandTemplate("top rated {city} eateries", null, "austin")).toBe("top rated austin eateries");
  });

  it("returns null when a present placeholder has no value (skip with warning)", () => {
    expect(expandTemplate("best {category} in {city}", null, null)).toBeNull();
    expect(expandTemplate("best {category} in austin", null, "austin")).toBeNull();
  });

  it("inactive queries are excluded from expansion", () => {
    const result = expandQueries([row({ id: "q-on" }), row({ id: "q-off", active: 0 })]);
    expect(result.expanded.map((e) => e.queryId)).toEqual(["q-on"]);
    expect(result.warnings).toHaveLength(0);
  });

  it("placeholderless-value queries are skipped with a warning in the run", () => {
    const result = expandQueries([row({ id: "q-bad", category: null, city: null })]);
    expect(result.expanded).toHaveLength(0);
    expect(result.warnings[0]).toContain("Skipped query");
    expect(result.warnings[0]).toContain("best {category} in {city}");
  });

  it("expansion order follows input row order", () => {
    const result = expandQueries([row({ id: "a" }), row({ id: "b" })]);
    expect(result.expanded.map((e) => e.queryId)).toEqual(["a", "b"]);
  });
});
