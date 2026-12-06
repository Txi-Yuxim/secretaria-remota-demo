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

/** Straight or curly quotes around the whole keyword: "não acorda", “apagou”. */
const EXACT_MARK = /^\s*["“”].*["“”]\s*$/su;

/**
 * Whether a keyword is in quotes: for emergencies, it then matches only as typed, whole words
 * together, without the start of a longer word, a typo, words in between or joined words.
 * Elsewhere every keyword already matches whole words, so quotes change nothing there.
 */
export function isExactKeyword(keyword: string): boolean {
  return EXACT_MARK.test(keyword) && keyword.trim().length >= 2;
}

/**
 * The keyword as compared: normalized, with a final `*` or the quotes kept (two lists agree on
 * repeats, and "não acorda" in quotes is not a repeat of the same words without them).
 */
export function keywordKey(keyword: string): string {
  if (isExactKeyword(keyword)) {
    const key = normalizeText(keyword);
    return key ? `"${key}"` : key;
  }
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
/** Words of the message allowed between two words of an emergency expression. */
const EMERGENCY_MAX_GAP = 2;
/** Shortest expression, written without spaces, that one fused word matches with one typo. */
const EMERGENCY_JOINED_TYPO_MIN = 8;

/** Abbreviations read as the full word, only to look for emergencies ("n consigo respirar"). */
const EMERGENCY_ABBREVIATIONS: Readonly<Record<string, string>> = {
  n: 'nao',
  q: 'quero',
  qro: 'quero',
  kero: 'quero',
  to: 'estou',
  ta: 'esta',
  pra: 'para',
  d: 'de',
};

/** A word as the emergency search compares it: normalized, 0 read as o. */
function emergencyWord(word: string): string {
  return word.replace(/0/g, 'o');
}

function expandAbbreviation(word: string): string {
  return EMERGENCY_ABBREVIATIONS[word] ?? word;
}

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

interface EmergencyToken {
  /** Normalized, 0 read as o. */
  word: string;
  /** The same, with abbreviations expanded. */
  expanded: string;
  /** Where the word is in the original text. */
  start: number;
  end: number;
}

/** The words of the message, with where each one is in the original text. */
function emergencyTokens(text: string): EmergencyToken[] {
  const tokens: EmergencyToken[] = [];
  for (const match of text.matchAll(/[\p{L}\p{M}\p{N}]+/gu)) {
    for (const part of normalizeText(match[0]).split(' ')) {
      if (!part) continue;
      const word = emergencyWord(part);
      tokens.push({
        word,
        expanded: expandAbbreviation(word),
        start: match.index,
        end: match.index + match[0].length,
      });
    }
  }
  return tokens;
}

/** Where an emergency keyword was found in the original text (`text.slice(start, end)`). */
export interface EmergencySpan {
  start: number;
  end: number;
}

/** The keyword's words, in order, each followed by at most EMERGENCY_MAX_GAP other words. */
function findWithGaps(keys: readonly string[], tokens: readonly EmergencyToken[]): number[] | null {
  const from = (j: number, first: number, last: number): number[] | null => {
    for (let i = first; i <= last && i < tokens.length; i++) {
      if (!emergencyWordMatches(keys[j]!, tokens[i]!.expanded)) continue;
      if (j === keys.length - 1) return [i];
      const rest = from(j + 1, i + 1, i + 1 + EMERGENCY_MAX_GAP);
      if (rest) return [i, ...rest];
    }
    return null;
  };
  return from(0, 0, tokens.length - 1);
}

/** An expression in quotes: the same words, together, as typed (abbreviations still read). */
function findExact(keys: readonly string[], tokens: readonly EmergencyToken[]): number | null {
  for (let first = 0; first + keys.length <= tokens.length; first++) {
    if (keys.every((key, j) => tokens[first + j]!.expanded === key)) return first;
  }
  return null;
}

/**
 * An expression of several words written without (some) spaces: "dornopeito", "falta dear".
 * Joined message words must equal it exactly, from the start of a word to the end of a word; a
 * single fused word of 8 letters or more may also have one typo.
 */
function findJoined(joined: string, tokens: readonly EmergencyToken[]): [number, number] | null {
  for (let first = 0; first < tokens.length; first++) {
    let acc = '';
    for (let last = first; last < tokens.length; last++) {
      acc += tokens[last]!.word;
      if (acc.length > joined.length + 1) break;
      const fusedTypo =
        last === first && joined.length >= EMERGENCY_JOINED_TYPO_MIN && withinOneTypo(joined, acc);
      if (acc === joined || fusedTypo) return [first, last];
    }
  }
  return null;
}

/**
 * Where the first emergency keyword is in `text`, or null. Wider than `matchesAny`, only for
 * emergencies (rule 4), because a missed emergency costs more than a false alarm, which only
 * calls a person:
 * - each word of a keyword also matches longer words that start with it (3 letters or more:
 *   "desmai" in "desmaiei") and, from 5 letters, with one typo ("peto", "pieto" for "peito");
 * - up to 2 other words may come between the words of an expression ("dor forte no peito");
 * - common abbreviations are read in full ("n", "q", "qro", "kero", "to", "ta", "pra", "d");
 * - an expression may be written without spaces ("dornopeito"), and 0 is read as o ("d0r");
 * - a keyword in quotes ("não acorda") is exact: none of the above but abbreviations and 0 for o.
 * No list covers every emergency: the doctor reviews and approves hers (CLAUDE.md, section 14).
 */
export function findEmergency(text: string, keywords: readonly string[]): EmergencySpan | null {
  const tokens = emergencyTokens(text);
  let found: EmergencySpan | null = null;
  const keep = (first: number, last: number) => {
    const span = { start: tokens[first]!.start, end: tokens[last]!.end };
    if (!found || span.start < found.start) found = span;
  };
  for (const keyword of keywords) {
    const exact = isExactKeyword(keyword);
    const words = normalizeText(exact ? keyword : keyword.replace(PREFIX_MARK, ''))
      .split(' ')
      .filter(Boolean)
      .map(emergencyWord);
    if (words.length === 0) continue;
    if (exact) {
      const at = findExact(words.map(expandAbbreviation), tokens);
      if (at !== null) keep(at, at + words.length - 1);
      continue;
    }
    const at = findWithGaps(words.map(expandAbbreviation), tokens);
    if (at) keep(at[0]!, at.at(-1)!);
    if (words.length > 1) {
      const joined = findJoined(words.join(''), tokens);
      if (joined) keep(...joined);
    }
  }
  return found;
}

/** Whether any emergency keyword is in `text` (see `findEmergency`). */
export function matchesEmergency(text: string, keywords: readonly string[]): boolean {
  return findEmergency(text, keywords) !== null;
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
