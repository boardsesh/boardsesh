// Times that climbers type in a comment on a video: "0:07 left foot". They are links to that moment. Nothing is
// kept about them, so they are found again each time the comment is drawn.

/** Not part of a longer number, such as "1:02:03" or "10:075". */
const TIME = /(?<![\d:.])(\d{1,2}):([0-5]\d)(?![\d:])/g;

/** A piece of the text. `seconds` is null for words, and where a link goes for a time. */
export type CommentPiece = { text: string; seconds: number | null };

/** The text in pieces. A time the video doesn't have stays words, like the score of a comp or the hour to meet. */
export function piecesOf(body: string, videoSeconds: number | null): readonly CommentPiece[] {
  const pieces: CommentPiece[] = [];
  let done = 0;
  for (const match of videoSeconds === null ? [] : body.matchAll(TIME)) {
    const seconds = Number(match[1]) * 60 + Number(match[2]);
    if (seconds > (videoSeconds ?? 0)) {
      continue;
    }
    if (match.index > done) {
      pieces.push({ text: body.slice(done, match.index), seconds: null });
    }
    pieces.push({ text: match[0], seconds });
    done = match.index + match[0].length;
  }
  if (done < body.length) {
    pieces.push({ text: body.slice(done), seconds: null });
  }
  return pieces;
}

/** Puts a time after what they typed, with a space on either side so they can go on typing. */
export function withTime(draft: string, time: string): string {
  const before = draft === '' || /\s$/.test(draft) ? draft : `${draft} `;
  return `${before}${time} `;
}
