# The word filter on comments

The server refuses a comment that attacks somebody. App Store guideline 1.2 asks for a filter before
comments on videos open to everyone, and it covers every comment: on videos once they have them, and today
on logs, sessions, climbs, playlists, boards, gyms and proposals. Issue
[#9146](https://github.com/boardsesh/boardsesh/issues/9146).

The code is `packages/backend/src/services/comment-filter/`. `addComment` and `updateComment` ask it before
they write anything, and so does `postGymNotice` for a [gym's notice](gym-notices.md).

## What is refused

- Slurs against people: their origin, religion, skin colour, gender, disability or who they love.
- Direct threats, and telling somebody to hurt themselves, when that is all the sentence says.
- Threats that no friend would say as a joke, such as rape or killing a whole people, anywhere.

## What isn't

- **Swearing.** Climbers swear, at holds and at each other.
- **Climbing words that look bad.** A hold can kill you, and you can hang yourself off a jug. Rock has dykes.
- **Banter, advice and denials.** "I'll kill you if you spoil the beta" is a friend. Any other word in the sentence
  lets a threat through, and a comma is not the end of a sentence.
- **Anything we aren't sure of.** Refusing a kind comment costs a climber who did nothing wrong, and they can't argue
  with it. For what gets through there are [blocking](blocking.md) and
  [reports](comment-reports.md).
- **What somebody says about themselves.** The filter can't help them, and refusing it would only shut them up.

It doesn't try to be clever. Letters with dots or spaces between them, stars, other alphabets that look like
ours, insults without a listed word and pictures made of characters all get through.

## Where it doesn't look

- **The reason in a climb report or a hide proposal.** It lands in the thread of the proposal, but it may have to
  quote the words it is about. Editing it later does go through the filter.
- **The note on a log**, names, bios and descriptions. They aren't comments. Climbers report those as a
  [climb](climb-moderation.md), a [climber](climber-reports.md), or a [board or gym](directory-reports.md).
- **Comments from before the filter.** They stay until somebody edits them.

## What the climber sees

`COMMENT_WORDS_REFUSED`, with "This can't be posted. Change the words and try again." An app that doesn't know
the code shows its usual line about a comment that didn't send. The app and www both keep the text in the field. On
www that holds while the thread reads itself again, which it does on every comment anybody posts.

The server's own logs say `[CommentFilter] Refused a comment` and which list it was, such as `de`. Never the text,
never who. The app's error tracking gets the operation and the code, not the comment
([what a report says about a failed request](../analytics/mobile-error-telemetry.md#what-a-report-says-about-a-failed-request)).
That part came with an app update, so a phone on an older one doesn't have it yet.

## How it reads

One list per language, and every list counts for every comment, because nobody says which language they write in.

- Whole words only, so a name or a place that holds a listed word is fine.
- Capitals, accents, full-width letters and invisible characters make no difference.
- `0 1 3 4 5 7 @ $ ! |` count as the letters they look like when they stand inside a word.
- A letter held for three or longer is the same letter. Two for one isn't: that is often another word.
- **Chinese has no spaces**, so an entry is found anywhere between two other signs. Two characters are often the
  end of one word and the start of the next, so entries are longer than the word they are about, or have to be the
  whole sentence.
- One known mistake: a comment that says only "Kys" is refused, as a call to suicide in English. In Danish it is a
  kiss. At the end of a longer comment it is fine.

## Changing a list

The lists are in `lists/`, one file per language. **They are offensive on purpose.** Add a word when it is hard to
think of a kind comment with it.

1. Say it in all six languages, and in the neighbours' (Portuguese, Dutch, Danish, Norwegian, Swedish). A slur in
   one language is "ignore", "kiss" or a first name in another. Try it with `'s` too, which reads as a plural.
2. Think of a gym: holds, colours, falling, hanging, killing it. If one reading is innocent, list a longer phrase,
   or use `^` (only at the start of a sentence), `$` (only at the end) or `=` (only as the whole comment). Threats
   and telling somebody to hurt themselves always get `^` and `$`, unless no friend would say it as a joke.
3. Write every form out, plurals included. German glues words together, so each glued form needs its own entry.
4. Add the innocent sentences you thought of to `__tests__/climbing-words.ts`.
5. Run `vp test run --project backend packages/backend/src/services/comment-filter`. It tries every entry in many
   disguises, and reads everything the app says in its six languages to see that all of it is allowed.

A failed test names an entry by its place (`de 12`), so the words don't end up in CI's output.

To take a wrong refusal out, delete the entry or make it longer, and add the comment it refused to
`climbing-words.ts`, reworded if it came from a climber.
