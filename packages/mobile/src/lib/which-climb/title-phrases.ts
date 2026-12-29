// OCR is noisy around apostrophes, diacritics and spaces between words.
// Keep the original spelling for the SQLite lookup and compare folded forms.
type Phrase = { text: string; key: string; cue: boolean };
const grade = /(?:^|[\s,;:|/([–—-])(?:v\s*(?:[0-9]{1,2}|[il]o|[il])|[4-9][abc])\+?(?=$|[^a-z0-9])/i;
const quotation = /["“«„]([^"”»]+)["”»]/u;
const separator = /\s*(?:@\s*\d{2}|\b\d{2}\s*°|\bon (?:the )?(?:kilter|moon|tension)\s*board\b|\bset by\b)/i;
const signage =
  /^(?:(?:kilter|tension|moon|decoy|grasshopper)(?:board)?\d*|moonboardmini|benchmark|mini|lemur|climbing|kletterhalle|reels|friends|addcomment|instagram|follow|comment|share|likes|training|spraywall)$/;

function fold(text: string) {
  return text
    .normalize('NFKD')
    .toLowerCase()
    .replace(/ß/g, 'ss')
    .replace(/[^\p{L}\p{N}]/gu, '');
}

function splitGrade(text: string, next = '') {
  // A version can be part of the name ("... v2 V9 @ 50°"). Keep it
  // when another V grade follows, but still strip paired V / Font grades.
  const first = text.match(grade);
  if (!first) {
    return { before: text, after: '', marked: false };
  }
  const suffix = text.slice((first.index ?? 0) + first[0].length);
  const version = first.index && /v/i.test(first[0]) && /^[^\p{L}\p{N}]*v\s*\d/iu.test(suffix + ' ' + next);
  return {
    before: version ? text.slice(0, first.index) + first[0] : text.slice(0, first.index),
    after: suffix,
    marked: true,
  };
}

export function titlePhrases(lines: readonly string[]): Phrase[] {
  const result = new Map<string, Phrase>();
  function add(raw: string, cue: boolean) {
    const text = raw.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '').trim();
    const key = fold(text);
    if (key.length < (cue ? 3 : 8) || key.length > 54 || !/\p{L}{2}/u.test(key) || signage.test(key)) {
      return;
    }
    if (!result.has(text) || cue) {
      result.set(text, { text, key, cue });
    }
  }
  const rows = lines.slice(0, 32).map((line) => line.slice(0, 160).trim());
  for (const [index, line] of rows.entries()) {
    const quote = line.match(quotation);
    if (quote) {
      add(quote[1], true);
      // A grade inside the quoted title belongs to the name. Parsing
      // the same line again could promote the unversioned parent.
      if (grade.test(line.slice((quote.index ?? 0) + quote[0].length))) {
        continue;
      }
    }
    if (!line || line.startsWith('@') || line.includes('://')) {
      continue;
    }
    const name = line.split(separator, 1)[0];
    const next = rows[index + 1] ?? '';
    const { marked, before, after } = splitGrade(name, next);
    const evidence = marked || name !== line;
    const followed = grade.test(next);
    add(before, evidence || followed);
    if (marked && !before.trim()) {
      add(after, true);
    }
    if (next && !evidence && !next.startsWith('@') && !next.includes('://') && !signage.test(fold(before))) {
      const second = splitGrade(next).before;
      if (second.trim() && !signage.test(fold(second))) {
        add(before + ' ' + second, followed);
      }
    }
  }
  return [...result.values()].sort((a, b) => Number(b.cue) - Number(a.cue)).slice(0, 12);
}

// A bounded shortlist, even if the image contains a long credits screen.
// Use either end so a recognition error at one end can still be corrected.
export function titleEnds(phrases: readonly Phrase[]) {
  const left = new Set<string>();
  const right = new Set<string>();
  const exact = new Set<string>();
  for (const { text, key } of phrases) {
    const unaccented = text.normalize('NFKD').replace(/\p{M}/gu, '');
    for (const name of [text, key, unaccented, text.replace(/[‘’]/g, "'"), text.replace(/['‘]/g, '’')]) {
      exact.add(name);
      left.add(name.slice(0, 5));
      right.add(name.slice(-5));
    }
  }
  return { left: [...left], right: [...right], exact: [...exact] };
}

function oneEdit(a: string, b: string) {
  if (Math.abs(a.length - b.length) > 1) {
    return false;
  }
  let i = 0;
  while (i < a.length && a[i] === b[i]) {
    i++;
  }
  return a.slice(i + Number(a.length >= b.length)) === b.slice(i + Number(b.length >= a.length));
}

// Popularity only breaks ties between names with the same evidence.
export function titleScore(phrases: readonly Phrase[], name: string) {
  const key = fold(name);
  if (signage.test(key)) {
    return 0;
  }
  let best = 0;
  for (const phrase of phrases) {
    const exact = key === phrase.key;
    if (!exact && (!phrase.cue || key.length < 12 || !oneEdit(key, phrase.key))) {
      continue;
    }
    const score = Math.min(24, key.length) + (exact ? 10 : 0) + (phrase.cue ? 6 : 0);
    best = Math.max(best, score);
  }
  return best;
}
