/**
 * Matching what is typed against names. A name that starts with the query
 * comes first, then one with a word that does, then one that contains it, then
 * one whose letters spell it in order; equal matches keep the order they came
 * in, so the list settles as the query grows instead of reshuffling.
 */

const wordStart = /[\p{L}\p{N}]+/gu;

/** Lower case without accents, so "cafe" finds "Café". */
export function fold(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

/** Where the words of TEXT begin. */
function wordStarts(text: string): number[] {
  return [...text.matchAll(wordStart)].map((match) => match.index);
}

/**
 * How well one TERM matches TEXT, both folded; 0 if it does not. The classes
 * are far enough apart that a better class always wins, and inside one an
 * earlier, tighter match does.
 */
function scoreTerm(term: string, text: string): number {
  if (term === "" || text === "") return 0;
  if (text === term) return 1000;
  if (text.startsWith(term)) return 900;

  const starts = wordStarts(text);
  const word = starts.findIndex((at) => text.startsWith(term, at));
  if (word >= 0) return 800 - word;

  // Initials: "ve" finds "Visual Editor", "gte" "GNOME Text Editor".
  if (term.length >= 2 && term.length <= starts.length) {
    for (let first = 0; first + term.length <= starts.length; first++) {
      if ([...term].every((letter, index) => text[starts[first + index]!] === letter)) {
        return 700 - first;
      }
    }
  }

  const inside = text.indexOf(term);
  if (inside >= 0) return 600 - Math.min(inside, 99);

  // Letters in order, as long as they stay close together: "frfx" finds
  // "firefox", but three letters scattered over a sentence find nothing.
  if (term.length < 3) return 0;
  let best = 0;
  for (const start of starts) {
    if (text[start] !== term[0]) continue;
    let at = start;
    let gaps = 0;
    let matched = 1;
    while (matched < term.length) {
      const next = text.indexOf(term[matched]!, at + 1);
      if (next < 0) break;
      gaps += next - at - 1;
      at = next;
      matched++;
    }
    if (matched === term.length && gaps <= term.length) best = Math.max(best, 400 - gaps * 10);
  }
  return best;
}

/**
 * How well QUERY matches NAME, helped by KEYWORDS (a description, other names),
 * which count for less than the name; 0 if any word of the query matches
 * neither.
 */
export function score(query: string, name: string, keywords: readonly string[] = []): number {
  const terms = fold(query).split(/\s+/).filter(Boolean);
  if (terms.length === 0) return 0;
  const folded = fold(name);
  const extra = keywords.map(fold);
  let total = 0;
  for (const term of terms) {
    let best = scoreTerm(term, folded);
    for (const keyword of extra) {
      // Keywords are prose: only whole-word starts count there, and never as much as the name.
      const found = scoreTerm(term, keyword);
      if (found >= 700) best = Math.max(best, found / 4);
    }
    if (best === 0) return 0;
    total += best;
  }
  // The whole query as one phrase counts over its words apart: "text ed" finds "Text Editor" first.
  if (terms.length > 1) total += scoreTerm(terms.join(" "), folded) / 2;
  return total / terms.length;
}

/** ITEMS that match QUERY, best first; all of them, in their own order, for an empty query. */
export function rank<T>(
  query: string,
  items: readonly T[],
  nameOf: (item: T) => string,
  keywordsOf?: (item: T) => readonly string[],
): T[] {
  if (query.trim() === "") return [...items];
  return items
    .map((item, order) => ({ item, order, score: score(query, nameOf(item), keywordsOf?.(item)) }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || a.order - b.order)
    .map((entry) => entry.item);
}
