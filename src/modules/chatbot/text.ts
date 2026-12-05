/**
 * Plain keyword matching, no generative AI (CLAUDE.md, section 8). Text and keywords are compared
 * without accents, case or punctuation, as whole words: "dor" matches "estou com dor" but not
 * "Maria das Dores", and "marcar" never matches "remarcar". A keyword ending in `*` matches the
 * start of a word: "remedi*" matches "remédio" and "remédios".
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

const PREFIX_MARK = /\*\s*$/;

/** Whether a keyword ends in `*`: its last word then matches the start of a word. */
export function isPrefixKeyword(keyword: string): boolean {
  return PREFIX_MARK.test(keyword);
}

/** The keyword as compared: normalized, with a final `*` kept (two lists agree on repeats). */
export function keywordKey(keyword: string): string {
  const key = normalizeText(keyword.replace(PREFIX_MARK, ''));
  return key && isPrefixKeyword(keyword) ? `${key}*` : key;
}

/**
 * Whether `keyword` (a word or a phrase) appears in `normalized` as whole words. A keyword
 * ending in `*` ("remedi*") also matches longer words that start with it ("remédios"), still
 * from the start of a word ("premedicação" does not match "medica*").
 */
export function containsKeyword(normalized: string, keyword: string): boolean {
  const key = normalizeText(keyword.replace(PREFIX_MARK, ''));
  if (!key) return false;
  return ` ${normalized} `.includes(isPrefixKeyword(keyword) ? ` ${key}` : ` ${key} `);
}

/**
 * Whether `a` and `b` differ by at most one typo: one letter changed, added, removed, or two
 * neighbours swapped.
 */
export function withinOneTypo(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  const restA = a.slice(i);
  const restB = b.slice(i);
  if (a.length === b.length) {
    return (
      restA.slice(1) === restB.slice(1) ||
      (restA[0] === restB[1] && restA[1] === restB[0] && restA.slice(2) === restB.slice(2))
    );
  }
  return a.length > b.length ? restA.slice(1) === restB : restA === restB.slice(1);
}

/** Shortest word an emergency keyword word matches as the start of a longer word. */
const EMERGENCY_PREFIX_MIN = 3;
/** Shortest word an emergency keyword word matches with one typo. */
const EMERGENCY_TYPO_MIN = 5;

/** One word of an emergency keyword against one word of the message. */
function emergencyWordMatches(key: string, word: string): boolean {
  if (word === key) return true;
  if (key.length >= EMERGENCY_PREFIX_MIN && word.startsWith(key)) return true;
  if (key.length < EMERGENCY_TYPO_MIN) return false;
  // One typo in the word itself, or in its start when the word goes on ("desmaio" ~ "desmaiei").
  for (let n = key.length - 1; n <= key.length + 1 && n <= word.length; n++) {
    if (withinOneTypo(key, word.slice(0, n))) return true;
  }
  return false;
}

/**
 * Whether any emergency keyword is in `text`. Wider than `matchesAny`, only for emergencies
 * (rule 4): each word of a keyword also matches longer words that start with it (3 letters or
 * more: "desmai" in "desmaiei") and, from 5 letters, with one typo ("peto", "pieto" for
 * "peito"). A missed emergency costs more than a false alarm, which only calls a person.
 */
export function matchesEmergency(text: string, keywords: readonly string[]): boolean {
  const words = normalizeText(text).split(' ');
  return keywords.some((keyword) => {
    const keys = normalizeText(keyword.replace(PREFIX_MARK, '')).split(' ').filter(Boolean);
    if (keys.length === 0) return false;
    for (let start = 0; start + keys.length <= words.length; start++) {
      if (keys.every((key, j) => emergencyWordMatches(key, words[start + j]!))) return true;
    }
    return false;
  });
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

/**
 * Whether the message accepts the consent text: only "sim" or "concordo" (any accents, case or
 * punctuation), never a vague "ok", "s", "pode" or "quero" (LGPD: a clear agreement).
 */
export function isConsent(text: string): boolean {
  return ['sim', 'concordo', 'sim concordo', 'eu concordo'].includes(normalizeText(text));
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
    const keyword = raw
      .trim()
      .replace(/\s+/g, ' ')
      .replace(/\s*\*$/, '*');
    const key = keywordKey(keyword);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    result.push(keyword);
  }
  return result;
}
