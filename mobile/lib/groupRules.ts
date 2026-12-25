// Recurring payments under their category, for the list screen (D-079). Pure (no React Native),
// so it can be checked with `node --test lib/groupRules.test.mjs`.

/** Categories in alphabetical order, soonest due first inside each. */
export function groupRules<T extends { category_name: string; next_due_on: string }>(rules: T[]): [string, T[]][] {
  const groups = new Map<string, T[]>();
  // "YYYY-MM-DD" sorts as text.
  for (const r of [...rules].sort((a, b) => a.next_due_on.localeCompare(b.next_due_on))) {
    const list = groups.get(r.category_name);
    if (list) list.push(r);
    else groups.set(r.category_name, [r]);
  }
  return [...groups].sort(([a], [b]) => a.localeCompare(b));
}
