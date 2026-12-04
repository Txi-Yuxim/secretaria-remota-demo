/**
 * Plain keyword matching, no generative AI (CLAUDE.md, section 8). Text and keywords are compared
 * without accents, case or punctuation, as whole words: "dor" matches "estou com dor" but not
 * "Maria das Dores", and "marcar" never matches "remarcar".
 */

/** Lower case, no accents, words separated by single spaces. */
export function normalizeText(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** Whether `keyword` (a word or a phrase) appears in `normalized` as whole words. */
export function containsKeyword(normalized: string, keyword: string): boolean {
  const key = normalizeText(keyword);
  if (!key) return false;
  return ` ${normalized} `.includes(` ${key} `);
}

/** The keywords of `keywords` found in `text`. */
export function matchedKeywords(text: string, keywords: readonly string[]): string[] {
  const normalized = normalizeText(text);
  return keywords.filter((keyword) => containsKeyword(normalized, keyword));
}

/** Whether any of `keywords` is in `text`. */
export function matchesAny(text: string, keywords: readonly string[]): boolean {
  return matchedKeywords(text, keywords).length > 0;
}

/** A menu choice: the message is only a number ("2", " 2. ", "2)"). */
export function choiceNumber(text: string): number | null {
  const match = /^\s*(\d{1,2})\s*[.)-]?\s*$/.exec(text);
  return match ? Number(match[1]) : null;
}

/** Whether the message is a "yes". */
export function isYes(text: string): boolean {
  return ['sim', 's', 'confirmo', 'concordo', 'pode', 'ok', 'quero'].includes(normalizeText(text));
}

/** Whether the message is a "no". */
export function isNo(text: string): boolean {
  return ['nao', 'n', 'nao quero', 'desisto'].includes(normalizeText(text));
}

/**
 * A keyword list typed by the doctor: one per line or separated by commas, without empty or
 * repeated entries (compared without accents or case), in the order given.
 */
export function parseKeywordList(input: string): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of input.split(/[\n,;]/)) {
    const keyword = raw.trim().replace(/\s+/g, ' ');
    const key = normalizeText(keyword);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    result.push(keyword);
  }
  return result;
}
