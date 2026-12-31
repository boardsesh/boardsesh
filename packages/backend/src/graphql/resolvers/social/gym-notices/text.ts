import { COMMENT_REPORT_REASONS } from '@boardsesh/db/schema';
import { z } from 'zod';
import { ReportNoteSchema, SAY_WHAT_IS_WRONG, saysWhatIsWrong } from '../../climb-videos/input';

/** As long as the column in `gym_notices`. */
const MAX_LENGTH = 280;

// NULs, which Postgres refuses, and marks that turn the direction of the text around them.
const UNWANTED = /[\0\u202A-\u202E\u2066-\u2069]/g;
const LINE_BREAK = /\r\n|[\r\v\f\u0085\u2028\u2029]/g;
const EMPTY_LINES = /\n(?:[^\S\n]*\n){2,}/g;
// Something besides spaces and characters that draw nothing: control characters, fillers
// that Unicode calls ignorable (U+3164, U+115F, U+034F) and the blank braille pattern.
const HAS_WORDS = /[^\s\p{C}\p{Default_Ignorable_Code_Point}\u2800]/u;

export const NoticeBodySchema = z
  .string()
  .transform((body) => body.replace(UNWANTED, '').replace(LINE_BREAK, '\n').replace(EMPTY_LINES, '\n\n').trim())
  .pipe(
    z
      .string()
      .regex(HAS_WORDS, 'Write something first')
      .max(MAX_LENGTH, `Keep it to ${MAX_LENGTH} characters or fewer`),
  );

export const ReportGymNoticeSchema = z
  .object({
    noticeUuid: z.uuid('Invalid notice id'),
    reason: z.enum(COMMENT_REPORT_REASONS),
    note: ReportNoteSchema,
  })
  .refine(saysWhatIsWrong, SAY_WHAT_IS_WRONG);

export const ResolveGymNoticeReportsSchema = z.object({
  noticeUuid: z.uuid('Invalid notice id'),
  decision: z.enum(['REMOVE', 'KEEP']),
});

const LINKS = [
  /[a-z][a-z0-9+.-]*:\/\//i,
  /\bwww\./i,
  // A mail address, whatever it ends in. Never a handle or a number ("V4@40.5").
  /\S@\S+\.\p{L}{2,}/u,
  // A name with an ending that is hardly ever a word after a forgotten space.
  /[\p{L}\p{N}-]\.(?:com|net|org|io|gg|biz)(?![\p{L}\p{N}-])/iu,
  // Endings that are also words or could be one: only in lower case, because the next
  // sentence starts with a capital ("Ends Friday.Shop is open").
  /[\p{L}\p{N}-]\.(?:app|dev|info|shop|store|club|online|site|link|xyz|co|eu|uk|de|fr|es|ch|nl|nz|au|ca|ly|tv|at|be|us|cn|live)(?![\p{L}\p{N}-])/u,
  // "it" starts too many sentences, so only where none goes on. "gym.it today" gets through.
  /[\p{L}\p{N}-]\.it(?=$|\n|[^\s\p{L}\p{N}-])/u,
  // Anything else, once a path follows it. "Mon.Fri/Sat" has a capital, "a.m./p.m." one letter.
  /[\p{L}\p{N}-]\.[a-z]{2,}\/[^\s/]/u,
];

/** Whether something in here would open a website. A notice is news from the gym, not an advert. */
export function hasLink(body: string): boolean {
  // Full-width letters and dots, and characters that draw nothing, don't hide one.
  const plain = body
    .normalize('NFKC')
    .replace(/[\p{Cf}\p{Default_Ignorable_Code_Point}]/gu, '')
    .replaceAll('\u3002', '.');
  return LINKS.some((link) => link.test(plain));
}
