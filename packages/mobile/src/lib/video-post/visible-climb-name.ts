import { realClimbName } from '../climb-name';

// Only compare with the climb they chose to post on. A logo, grade, handle
// or a few letters on their own are weak evidence of a caption.
const signage =
  /^(?:(?:kilter|moon|tension|decoy|grasshopper)(?:board)?\d*|moonboardmini|benchmark|lemur|climbing|spraywall|instagram|reels|friends|follow|untitled|unknownclimb)$/;
const grade = /(?:^|[\s,;:|/([–—-])(?:v\s*\d{1,2}|[4-9][abc])\+?(?=$|[^a-z0-9])/gi;
const angle = /\s*(?:@\s*\d{2}|\b\d{2}\s*°|\bon (?:the )?(?:kilter|moon|tension)\s*board\b|\bset by\b)/i;
const quotation = /["“«„]([^"”»]+)["”»]/u;

function fold(text: string) {
  return text
    .normalize('NFKD')
    .toLowerCase()
    .replace(/ß/g, 'ss')
    .replace(/[^\p{L}\p{N}]/gu, '');
}

export function titleToCheck(name: string) {
  const key = fold(realClimbName(name));
  return key.length >= 3 && /\p{L}{2}/u.test(key) && !signage.test(key) ? key : null;
}

/** No lookup, substring search or ranking. Short titles need a clear caption cue. */
export function showsClimbTitle(key: string, lines: readonly string[]) {
  const rows = lines.slice(0, 32).map((line) => line.slice(0, 160).trim());
  const matches = (text: string, marked: boolean) => (marked || key.length >= 8) && fold(text) === key;
  function check(line: string, next: string) {
    if (!line || line.includes('://') || line.startsWith('@')) {
      return false;
    }
    const quote = line.match(quotation);
    if (quote) {
      // Vision sometimes reads a final emoji as a stray letter and bracket.
      return matches(quote[1], true) || (key.length >= 12 && matches(quote[1].replace(/\s+[a-z]\)\s*$/i, ''), true));
    }
    const title = line.split(angle, 1)[0];
    const markers = [...title.matchAll(grade)];
    const follows = /^\s*(?:v\s*\d{1,2}|[4-9][abc])\+?(?:\b|$)/i.test(next);
    if (matches(title, follows || title !== line)) {
      return true;
    }
    if (!markers.length) {
      return false;
    }
    const first = markers[0];
    // When a version precedes a V grade, keep the version in the name.
    const marker = markers.findLast((part) => /v/i.test(part[0])) ?? first;
    if (marker.index === 0) {
      return matches(title.slice(marker[0].length), true);
    }
    if (follows && /v/i.test(marker[0]) && /^\s*v/i.test(next)) {
      return false;
    }
    return matches(title.slice(0, marker.index), true);
  }
  return rows.some((line, index) => {
    const next = rows[index + 1] ?? '';
    if (check(line, next)) {
      return true;
    }
    // A title split across two lines. Never combine labels or handles.
    return (
      !!line &&
      !!next &&
      !next.startsWith('@') &&
      !signage.test(fold(line)) &&
      !signage.test(fold(next)) &&
      check(line + ' ' + next, rows[index + 2] ?? '')
    );
  });
}
