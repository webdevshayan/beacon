/**
 * Stage 1 — query template expansion (docs/run-engine.md #1.1). Deterministic
 * per row: same template + same fields => same text => same cache key.
 */
export interface QueryRow {
  id: string;
  template: string;
  category: string | null;
  city: string | null;
  active: number;
}

export interface ExpandedQuery {
  queryId: string;
  text: string;
}

export interface ExpansionResult {
  expanded: ExpandedQuery[];
  warnings: string[];
}

export function expandTemplate(template: string, category: string | null, city: string | null): string | null {
  let text = template;
  if (text.includes("{category}")) {
    if (!category) return null;
    text = text.replaceAll("{category}", category);
  }
  if (text.includes("{city}")) {
    if (!city) return null;
    text = text.replaceAll("{city}", city);
  }
  return text.trim();
}

export function expandQueries(rows: readonly QueryRow[]): ExpansionResult {
  const expanded: ExpandedQuery[] = [];
  const warnings: string[] = [];
  for (const row of rows) {
    if (row.active !== 1) continue;
    const text = expandTemplate(row.template, row.category, row.city);
    if (text === null) {
      warnings.push(`Skipped query ${row.id} (${row.template}): placeholder without a value`);
      continue;
    }
    expanded.push({ queryId: row.id, text });
  }
  return { expanded, warnings };
}
