/**
 * Subsequence fuzzy matcher for the quick switcher. Higher score is better; null = no match.
 * Rewards consecutive characters and matches at word starts; prefers shorter candidates.
 */
export function fuzzyScore(query: string, candidate: string): { score: number; indices: number[] } | null {
  const q = query.toLowerCase().replace(/\s+/g, ' ').trim();
  if (!q) return { score: 0, indices: [] };
  const c = candidate.toLowerCase();
  const indices: number[] = [];
  let score = 0;
  let ci = 0;
  let prev = -2;
  for (const ch of q) {
    if (ch === ' ') continue;
    const found = c.indexOf(ch, ci);
    if (found < 0) return null;
    const atWordStart = found === 0 || /[\s/_\-.]/.test(c[found - 1] ?? '');
    score += 1 + (found === prev + 1 ? 5 : 0) + (atWordStart ? 3 : 0);
    indices.push(found);
    prev = found;
    ci = found + 1;
  }
  if (c.startsWith(q)) score += 10;
  score -= candidate.length * 0.05;
  return { score, indices };
}
