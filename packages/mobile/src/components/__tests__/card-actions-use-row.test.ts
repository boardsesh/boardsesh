import { describe, it, expect } from 'vitest';
import { MOBILE_ROOT, openingTags, readMobileSources, stripComments } from './source-scan';

// A card's own buttons sit at its trailing edge, near the thumb, through one
// component: CardActionRow (primary last, a quieter one before it, stacked full
// width at large text). See docs/design/velvet-components.md, "CardActionRow".
//
// A source scan, cheap on purpose: a component file named for a card, banner,
// prompt, nudge or tip must not render a `<Button` itself. A file whose
// buttons are something else (a sheet's body, a takeover over the board, a
// full-width form) is allowlisted with the reason.

/** `…Card.tsx`, `…CardView.tsx`, `…Banner.tsx`, `…Prompt.tsx`, `…Nudge.tsx`, `…Tip.tsx`, with platform forks. */
const CARD_FILE = /^src\/components\/.*(Card|Banner|Prompt|Nudge|NudgeCard|Tip)(View)?(\.(ios|android|web))?\.tsx$/;

/**
 * Card-named files allowed a `<Button` of their own. Shrink-only: a file that
 * no longer has one must leave the list. Each line says why.
 */
const OWN_BUTTONS_ALLOWLIST = new Map<string, string>([
  [
    'src/components/AppStorePrompt.web.tsx',
    'The Home card uses the row. The sign-in screen centres its button under the form, and the climb view is a one-line strip whose button already ends the line.',
  ],
  [
    'src/components/gym-arrival/GymArrivalCardView.tsx',
    'Switch shares the heading’s line, just before the ✕, so the card is as tall as its words. Under them, at a large text size or on a narrow phone, it uses the row.',
  ],
  [
    'src/components/gym-directory/GymLocationPrompt.tsx',
    'A centred placard on the gym map, like EmptyState. The LocationAskCard inside it uses the row.',
  ],
  [
    'src/components/gym-wifi/GymWifiCardView.tsx',
    'A grouped list: Join ends the row of the network it joins, with the password in the row under it.',
  ],
  [
    'src/components/integrations/SessionShareCard.tsx',
    "The session summary's share preview and its stack of full-width share buttons, not a card with an action row.",
  ],
  [
    'src/components/integrations/StravaCard.tsx',
    'Connected apps settings: Retry, Reconnect and Disconnect act as settings rows in a grouped card.',
  ],
  [
    'src/components/integrations/StravaOnboardingCard.tsx',
    "The offer's Not now and Never are equal dismissals at opposite edges under Strava's own artwork, which leads. OK in the full phase uses the row.",
  ],
  [
    'src/components/offline/OfflineNudgeCard.tsx',
    'Its offers carry board names and overflowed side by side, so they stay stacked full width. Not now and Never are equal dismissals at opposite edges.',
  ],
  [
    'src/components/outline-editor/SprayEditorBanner.tsx',
    'Spray-wall editor chrome: a one-line glass bar whose button already ends the line.',
  ],
  [
    'src/components/play-drawer/LostHoldsBanner.tsx',
    'A one-line banner above the board. Remix already ends the line at the trailing edge.',
  ],
  [
    'src/components/play-drawer/TrackEndCard.tsx',
    'A takeover card on the board: centred copy and full-width buttons, the primary on top.',
  ],
  [
    'src/components/play-drawer/WorkoutDoneCard.tsx',
    'A takeover card on the board: centred copy and full-width buttons, the primary on top.',
  ],
  [
    'src/components/play-drawer/WorkoutRestCard.tsx',
    "The rest timer on the board: Skip rest and Go now already sit at the line's end beside the clock.",
  ],
  [
    'src/components/session-screen/PartnerWorkoutCard.tsx',
    'Adopt later: up to four launch buttons mixed with notices, plus a timer button per block. The file is over 500 lines and needs a split first.',
  ],
]);

const SOURCES = readMobileSources();

function rendersOwnButton(source: string): boolean {
  return openingTags(stripComments(source), ['Button']).length > 0;
}

const CARD_FILES = [...SOURCES.keys()].filter((path) => CARD_FILE.test(path) && !path.endsWith('.stories.tsx'));

describe('card actions go through CardActionRow', () => {
  it('reads the card files it guards', () => {
    expect(MOBILE_ROOT).toBeTruthy();
    expect(CARD_FILES).toContain('src/components/you/BoardLinkPrompt.tsx');
    expect(CARD_FILES).toContain('src/components/location/LocationAskCard.tsx');
  });

  it('no card, banner, prompt, nudge or tip renders a Button itself', () => {
    const offenders = CARD_FILES.filter(
      (path) => !OWN_BUTTONS_ALLOWLIST.has(path) && rendersOwnButton(SOURCES.get(path) ?? ''),
    );
    // Hand the buttons to <CardActionRow primary={…} secondary={…} /> instead.
    expect(offenders).toEqual([]);
  });

  it.each([...OWN_BUTTONS_ALLOWLIST.keys()])(
    '%s still renders its own Button (delete it from the list if not)',
    (path) => {
      const source = SOURCES.get(path);
      expect(source, `${path} no longer exists`).toBeDefined();
      expect(rendersOwnButton(source ?? '')).toBe(true);
    },
  );
});

describe('the card button scanner', () => {
  it('finds a Button and ignores CardActionRow, comments and other components', () => {
    expect(rendersOwnButton(`<Button title="Link" onPress={x} />`)).toBe(true);
    expect(rendersOwnButton(`<CardActionRow primary={{ title: 'Link', onPress: x }} />`)).toBe(false);
    expect(rendersOwnButton(`// <Button title="Link" />`)).toBe(false);
    expect(rendersOwnButton(`<ButtonGroup />`)).toBe(false);
  });
});
