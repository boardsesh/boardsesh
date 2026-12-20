/**
 * Boards whose art has dark-mode siblings committed under `packages/web/public/images`.
 * A dark render of one of these asks for its dark art; every other board keeps its
 * light art on the dark field, which draws the same pixels under the same cache key.
 *
 * - MoonBoard is drawn for a white wall: its A-K / 1-18 labels and its black set B hold
 *   sheets measure ~1.1:1 against the dark field and vanish. scripts/generate-dark-board-art.ts
 *   lifts only those layers (issue #3885); the mobile app has drawn them since.
 * - Woods is hold sprites on an opaque white ground, which renders as a lit rectangle, so
 *   scripts/generate-woods-dark-art.ts keys that ground out (issue #4753).
 *
 * One copy for www (`board-renderer/util.ts`, whose util.test.ts fails if a board's image
 * directory gains a `.dark.webp` this set lacks) and the partner image service. Import-free
 * so the browser bundle can take it. Not an input to `BOARD_RENDER_VERSION`: a public
 * render's colour scheme is in its URL, so this set picks URLs, not the bytes behind one.
 * It is an input to `PARTNER_RENDER_VERSION`, whose dark theme it decides.
 */
export const BOARDS_WITH_DARK_ART: ReadonlySet<string> = new Set(['moonboard', 'woods']);
