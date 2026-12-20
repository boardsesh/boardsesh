/**
 * Writes `src/auth/partner/name-lookalike-table.ts`: the characters Unicode
 * says look like a Latin letter or digit, grouped by the letter they look like.
 * The partner name rules (`auth/partner/name-lookalikes.ts`) fold a name
 * through it before comparing it with the brand denylist.
 *
 * The source is UTS #39 `confusables.txt`, pinned to one Unicode version and to
 * the SHA-256 of that file, so a rerun only changes the table when the version
 * below changes, and a changed download stops the script. The table carries a
 * digest of its own entries (`UTS39_LATIN_LOOKALIKES_SHA256`), which a test
 * checks, so a hand edit that skips this script fails CI. Kept: one source
 * character, not ASCII, not a combining mark, whose prototype (accents removed)
 * is ASCII letters or digits, or a single Latin letter outside ASCII, such as
 * the small capital `ĸ` that Cyrillic `к` maps to. Which of those Latin
 * prototypes read as an ASCII letter is a judgement, so it lives in the rules
 * (`LETTER_FOLDS`), not here.
 *
 * Usage, from packages/backend (the formatter writes the file as committed):
 *   node --import tsx src/scripts/generate-partner-name-lookalikes.ts && vp fmt src/auth/partner/name-lookalike-table.ts
 */

import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const UNICODE_SECURITY_VERSION = '16.0.0';
const SOURCE_URL = `https://www.unicode.org/Public/security/${UNICODE_SECURITY_VERSION}/confusables.txt`;
/** SHA-256 of that `confusables.txt` (dated 2024-08-14), as downloaded on 2026-12-03. */
export const UNICODE_CONFUSABLES_SHA256 = '95bd0aad6dced5ebc63436f459c06ab21a8d107cd842fb57f5c3a1e91bca8611';
const OUTPUT_PATH = join(dirname(fileURLToPath(import.meta.url)), '../auth/partner/name-lookalike-table.ts');

/** Accents and other marks removed, the way the name rules fold a character. */
function withoutMarks(text: string): string {
  return text.normalize('NFKD').replace(/\p{M}/gu, '');
}

/** The prototype a character is grouped under, or null when it is not one the rules can use. */
export function latinPrototype(target: string): string | null {
  const bare = withoutMarks(target);
  if (/^[A-Za-z0-9]{1,3}$/.test(bare)) {
    return bare.toLowerCase();
  }
  if (/^\p{Script=Latin}$/u.test(bare)) {
    return bare;
  }
  return null;
}

/** Source characters by prototype, from the text of `confusables.txt`. */
export function lookalikesByPrototype(confusables: string): Map<string, number[]> {
  const grouped = new Map<string, number[]>();
  for (const line of confusables.split('\n')) {
    const fields = /^([0-9A-F]+)\s*;\s*([0-9A-F ]+?)\s*;\s*MA\b/.exec(line);
    if (!fields) {
      continue;
    }
    const sourceCodePoint = Number.parseInt(fields[1], 16);
    const source = String.fromCodePoint(sourceCodePoint);
    if (sourceCodePoint < 0x80 || /^\p{M}$/u.test(source)) {
      continue;
    }
    const target = String.fromCodePoint(...fields[2].split(/\s+/).map((hex) => Number.parseInt(hex, 16)));
    const prototype = latinPrototype(target);
    // A character that already folds to its prototype (an accented letter) needs no entry.
    if (!prototype || withoutMarks(source).toLowerCase() === prototype.toLowerCase()) {
      continue;
    }
    const sources = grouped.get(prototype) ?? [];
    sources.push(sourceCodePoint);
    grouped.set(prototype, sources);
  }
  return grouped;
}

/** A digest of the table's entries, the same however the file is formatted. */
export function lookalikeTableDigest(table: Readonly<Record<string, readonly number[]>>): string {
  const entries = Object.entries(table)
    .map(([prototype, codePoints]) => [prototype, [...codePoints].sort((left, right) => left - right)] as const)
    .sort(([left], [right]) => {
      if (left < right) {
        return -1;
      } else {
        if (left > right) {
          return 1;
        } else {
          return 0;
        }
      }
    });
  return createHash('sha256').update(JSON.stringify(entries)).digest('hex');
}

function hex(codePoint: number): string {
  return `0x${codePoint.toString(16).padStart(4, '0')}`;
}

export function renderLookalikeModule(grouped: Map<string, number[]>): string {
  const entries = [...grouped.entries()]
    .sort(([left], [right]) => {
      if (left < right) {
        return -1;
      } else {
        if (left > right) {
          return 1;
        } else {
          return 0;
        }
      }
    })
    .map(([prototype, codePoints]) => {
      const sorted = [...codePoints].sort((left, right) => left - right);
      const rows: string[] = [];
      for (let start = 0; start < sorted.length; start += 10) {
        rows.push(
          `    ${sorted
            .slice(start, start + 10)
            .map(hex)
            .join(', ')},`,
        );
      }
      return `  ${JSON.stringify(prototype)}: [\n${rows.join('\n')}\n  ],`;
    });
  const digest = lookalikeTableDigest(Object.fromEntries(grouped));
  return `/**
 * Generated by src/scripts/generate-partner-name-lookalikes.ts from Unicode
 * UTS #39 confusables.txt ${UNICODE_SECURITY_VERSION}. Do not edit by hand; rerun the script.
 *
 * Code points of characters that look like Latin letters or digits, keyed by
 * the prototype UTS #39 maps them to: ASCII letters or digits, or one Latin
 * letter outside ASCII. Data © 2024 Unicode, Inc., used under the Unicode
 * License v3 (https://www.unicode.org/license.txt).
 */
export const UTS39_LATIN_LOOKALIKES: Readonly<Record<string, readonly number[]>> = {
${entries.join('\n')}
};

/** \`lookalikeTableDigest\` of the table above, written with it. */
export const UTS39_LATIN_LOOKALIKES_SHA256 = '${digest}';
`;
}

async function main(): Promise<void> {
  const response = await fetch(SOURCE_URL);
  if (!response.ok) {
    throw new Error(`Could not download ${SOURCE_URL}: ${response.status}`);
  }
  const confusables = await response.text();
  const downloaded = createHash('sha256').update(confusables).digest('hex');
  if (downloaded !== UNICODE_CONFUSABLES_SHA256) {
    throw new Error(`${SOURCE_URL} has SHA-256 ${downloaded}, not the pinned ${UNICODE_CONFUSABLES_SHA256}.`);
  }
  const grouped = lookalikesByPrototype(confusables);
  writeFileSync(OUTPUT_PATH, renderLookalikeModule(grouped));
  const characters = [...grouped.values()].reduce((total, codePoints) => total + codePoints.length, 0);
  process.stdout.write(`Wrote ${characters} characters under ${grouped.size} prototypes to ${OUTPUT_PATH}\n`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().catch((error: unknown) => {
    process.stderr.write(`${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`);
    process.exitCode = 1;
  });
}
